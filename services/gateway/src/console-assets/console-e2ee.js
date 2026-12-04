const PROTOCOL_VERSION = 1;
const PROTOCOL_TAG = "rcodex-e2ee-v1";
const RELAY_PREFIX_PATTERN = /^\/(gw-[a-f0-9]{16})(?:\/|$)/;
const PIN_STORAGE_PREFIX = "rcodingRelayE2eePin:";
const NO_BODY_STATUSES = new Set([204, 205, 304]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function extractRelayGatewayId(basePath = "") {
  const match = String(basePath || "").match(RELAY_PREFIX_PATTERN);
  return match ? match[1] : "";
}

export function isPlaintextAllowedPath(pathname) {
  return (
    pathname === "/healthz"
    || pathname === "/e2ee/handshake"
    || pathname === "/e2ee/rpc"
    || pathname === "/"
    || pathname === "/console"
    || pathname.startsWith("/console/")
  );
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  if (!value) return new Uint8Array(0);
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  const normalized = String(value || "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const padding = normalized.length % 4 === 0
    ? ""
    : "=".repeat(4 - (normalized.length % 4));
  return base64ToBytes(`${normalized}${padding}`);
}

function buildIv(ivSalt, seq) {
  const iv = new Uint8Array(12);
  iv.set(ivSalt, 0);
  const view = new DataView(iv.buffer);
  view.setBigUint64(4, BigInt(seq), false);
  return iv;
}

function buildAad(kind, gatewayId, sessionId, seq, streamNonce) {
  const parts = [PROTOCOL_TAG, kind, gatewayId, sessionId];
  if (streamNonce !== undefined) {
    parts.push(streamNonce);
  }
  parts.push(String(seq));
  return textEncoder.encode(parts.join("|"));
}

export async function computeSafetyNumber(gatewayId, identityPub, cryptoImpl = globalThis.crypto) {
  const digest = new Uint8Array(
    await cryptoImpl.subtle.digest(
      "SHA-256",
      textEncoder.encode(`${gatewayId}:${identityPub}`),
    ),
  );
  let hex = "";
  for (let i = 0; i < 12; i += 1) {
    hex += digest[i].toString(16).padStart(2, "0").toUpperCase();
  }
  return hex.match(/.{1,4}/g).join("-");
}

class ReplayWindow64 {
  constructor() {
    this.highestSeq = 0;
    this.seenMask = 0n;
  }

  canAccept(seq) {
    if (!Number.isSafeInteger(seq) || seq <= 0) return false;
    if (seq > this.highestSeq) return true;
    const offset = this.highestSeq - seq;
    if (offset >= 64) return false;
    return (this.seenMask & (1n << BigInt(offset))) === 0n;
  }

  commit(seq) {
    if (!this.canAccept(seq)) return false;
    if (seq > this.highestSeq) {
      const shift = seq - this.highestSeq;
      this.seenMask = shift >= 64
        ? 1n
        : ((this.seenMask << BigInt(shift)) | 1n) & ((1n << 64n) - 1n);
      this.highestSeq = seq;
      return true;
    }
    const offset = this.highestSeq - seq;
    this.seenMask |= 1n << BigInt(offset);
    return true;
  }
}

async function deriveKeyBlock(subtle, ikm, salt, info) {
  const hkdfKey = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: textEncoder.encode(info),
    },
    hkdfKey,
    72 * 8,
  ));
  const c2gRaw = bits.slice(0, 32);
  const g2cRaw = bits.slice(32, 64);
  const [c2gKey, g2cKey] = await Promise.all([
    subtle.importKey("raw", c2gRaw, "AES-GCM", false, ["encrypt", "decrypt"]),
    subtle.importKey("raw", g2cRaw, "AES-GCM", false, ["encrypt", "decrypt"]),
  ]);
  return {
    c2gKey,
    g2cKey,
    c2gRaw,
    g2cRaw,
    c2gIvSalt: bits.slice(64, 68),
    g2cIvSalt: bits.slice(68, 72),
  };
}

function normalizeHeadersToRecord(headersInput) {
  const result = {};
  if (!headersInput) return result;
  if (headersInput instanceof Headers) {
    headersInput.forEach((value, key) => {
      result[key.toLowerCase()] = value;
    });
    return result;
  }
  if (Array.isArray(headersInput)) {
    for (const [key, value] of headersInput) {
      result[String(key).toLowerCase()] = String(value);
    }
    return result;
  }
  for (const [key, value] of Object.entries(headersInput)) {
    if (value !== undefined && value !== null) {
      result[key.toLowerCase()] = String(value);
    }
  }
  return result;
}

async function encodeRequestBody(body, headers) {
  if (body === undefined || body === null) {
    return "";
  }
  if (typeof body === "string") {
    return bytesToBase64(textEncoder.encode(body));
  }
  if (body instanceof Uint8Array) {
    return bytesToBase64(body);
  }
  if (body instanceof ArrayBuffer) {
    return bytesToBase64(new Uint8Array(body));
  }
  if (ArrayBuffer.isView(body)) {
    return bytesToBase64(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    if (!headers["content-type"]) {
      headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";
    }
    return bytesToBase64(textEncoder.encode(body.toString()));
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    // 利用浏览器标准 Response 序列化 FormData，完整保留 multipart boundary 并整体加密发送。
    const serialized = new Response(body);
    const contentType = serialized.headers.get("content-type");
    if (contentType) {
      headers["content-type"] = contentType;
    }
    const bytes = new Uint8Array(await serialized.arrayBuffer());
    return bytesToBase64(bytes);
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    if (body.type && !headers["content-type"]) {
      headers["content-type"] = body.type;
    }
    return bytesToBase64(new Uint8Array(await body.arrayBuffer()));
  }
  return bytesToBase64(textEncoder.encode(String(body)));
}

function readPinnedKey(storage, gatewayId) {
  if (!storage || !gatewayId) return null;
  try {
    const raw = storage.getItem(`${PIN_STORAGE_PREFIX}${gatewayId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.publicKey === "string" && parsed.publicKey) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function writePinnedKey(storage, gatewayId, publicKey, safetyNumber) {
  if (!storage || !gatewayId) return;
  try {
    storage.setItem(
      `${PIN_STORAGE_PREFIX}${gatewayId}`,
      JSON.stringify({
        publicKey,
        safetyNumber,
        pinnedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // 隐私模式或存储受限时退化为当前会话内存信任。
  }
}

function clearPinnedKey(storage, gatewayId) {
  if (!storage || !gatewayId) return;
  try {
    storage.removeItem(`${PIN_STORAGE_PREFIX}${gatewayId}`);
  } catch {
    // 忽略存储清理异常。
  }
}

function stripBasePath(urlString, basePath) {
  const origin = globalThis.location?.origin || "http://127.0.0.1";
  const parsed = new URL(urlString, origin);
  let pathname = parsed.pathname;
  if (basePath && pathname.startsWith(basePath)) {
    pathname = pathname.slice(basePath.length) || "/";
  }
  return {
    pathname,
    pathWithSearch: `${pathname}${parsed.search}`,
    parsed,
  };
}

export function createConsoleE2eeTransport({
  basePath = "",
  fetchImpl = (...args) => globalThis.fetch(...args),
  WebSocketImpl = globalThis.WebSocket,
  storage = globalThis.localStorage,
  cryptoImpl = globalThis.crypto,
  onVerifySafetyNumber = async () => true,
  onKeyMismatch = async () => false,
} = {}) {
  const gatewayId = extractRelayGatewayId(basePath);
  const enabled = Boolean(gatewayId);
  let activeSession = null;
  let handshakePromise = null;
  let memoryPinnedKey = null;

  function invalidateSession(sessionId) {
    if (!sessionId || activeSession?.sessionId === sessionId) {
      activeSession = null;
    }
  }

  function pinPublicKey(targetGatewayId, publicKey, safetyNumber) {
    if (!targetGatewayId || !publicKey) return;
    writePinnedKey(storage, targetGatewayId, publicKey, safetyNumber || "");
    if (targetGatewayId === gatewayId) {
      memoryPinnedKey = { publicKey, safetyNumber: safetyNumber || "" };
    }
  }

  async function verifyAndPinIdentity(identityPub, safetyNumber) {
    const pinned = readPinnedKey(storage, gatewayId) || memoryPinnedKey;
    if (pinned) {
      if (pinned.publicKey === identityPub) {
        return;
      }
      const expectedSafetyNumber = pinned.safetyNumber
        || await computeSafetyNumber(gatewayId, pinned.publicKey, cryptoImpl);
      const allowReset = await onKeyMismatch({
        gatewayId,
        expectedPublicKey: pinned.publicKey,
        expectedSafetyNumber,
        receivedPublicKey: identityPub,
        receivedSafetyNumber: safetyNumber,
        resetPin: () => {
          clearPinnedKey(storage, gatewayId);
          memoryPinnedKey = null;
        },
      });
      if (!allowReset) {
        const error = new Error("端到端加密身份密钥已变更，已拦截当前远程连接。");
        error.code = "E2EE_KEY_MISMATCH";
        throw error;
      }
      pinPublicKey(gatewayId, identityPub, safetyNumber);
      return;
    }
    const trusted = await onVerifySafetyNumber({
      gatewayId,
      publicKey: identityPub,
      safetyNumber,
    });
    if (!trusted) {
      const error = new Error("已取消安全码确认，远程加密连接未建立。");
      error.code = "E2EE_TRUST_CANCELLED";
      throw error;
    }
    pinPublicKey(gatewayId, identityPub, safetyNumber);
  }

  async function performHandshake() {
    if (!cryptoImpl?.subtle) {
      throw new Error("当前浏览器环境不支持 WebCrypto，无法建立端到端加密连接。");
    }
    const subtle = cryptoImpl.subtle;
    const clientEcdh = await subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    );
    const clientEphemeralPub = bytesToBase64Url(
      new Uint8Array(await subtle.exportKey("raw", clientEcdh.publicKey)),
    );
    const clientNonceBytes = new Uint8Array(16);
    cryptoImpl.getRandomValues(clientNonceBytes);
    const clientNonce = bytesToBase64Url(clientNonceBytes);

    const response = await fetchImpl(`${basePath}/e2ee/handshake`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        version: PROTOCOL_VERSION,
        clientEphemeralPub,
        clientNonce,
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.message || `加密握手失败：HTTP ${response.status}`);
      error.status = response.status;
      error.code = body.error || "E2EE_HANDSHAKE_FAILED";
      throw error;
    }

    const {
      sessionId,
      gatewayId: responseGatewayId,
      identityPub,
      safetyNumber,
      serverEphemeralPub,
      serverNonce,
      expiresAt,
      signature,
    } = body;

    if (
      body.version !== PROTOCOL_VERSION
      || responseGatewayId !== gatewayId
      || typeof sessionId !== "string"
      || typeof identityPub !== "string"
      || typeof serverEphemeralPub !== "string"
      || typeof serverNonce !== "string"
      || typeof signature !== "string"
    ) {
      throw new Error("Gateway 返回了无效的端到端加密握手数据。");
    }

    const expectedSafetyNumber = await computeSafetyNumber(gatewayId, identityPub, cryptoImpl);
    if (safetyNumber && safetyNumber !== expectedSafetyNumber) {
      throw new Error("端到端加密安全码校验不一致。");
    }

    const identityKey = await subtle.importKey(
      "raw",
      base64UrlToBytes(identityPub),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const transcript = textEncoder.encode(
      [
        PROTOCOL_TAG,
        "handshake",
        gatewayId,
        sessionId,
        clientEphemeralPub,
        clientNonce,
        serverEphemeralPub,
        serverNonce,
      ].join("|"),
    );
    const verified = await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      identityKey,
      base64UrlToBytes(signature),
      transcript,
    );
    if (!verified) {
      throw new Error("Gateway 身份签名校验失败，连接已拒绝。");
    }

    await verifyAndPinIdentity(identityPub, expectedSafetyNumber);

    const serverEphemeralKey = await subtle.importKey(
      "raw",
      base64UrlToBytes(serverEphemeralPub),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    const sharedSecret = new Uint8Array(await subtle.deriveBits(
      { name: "ECDH", public: serverEphemeralKey },
      clientEcdh.privateKey,
      256,
    ));
    const serverNonceBytes = base64UrlToBytes(serverNonce);
    const nonceConcat = new Uint8Array(clientNonceBytes.length + serverNonceBytes.length);
    nonceConcat.set(clientNonceBytes, 0);
    nonceConcat.set(serverNonceBytes, clientNonceBytes.length);
    const salt = new Uint8Array(await subtle.digest("SHA-256", nonceConcat));
    const keys = await deriveKeyBlock(
      subtle,
      sharedSecret,
      salt,
      `${PROTOCOL_TAG}|keys|${gatewayId}|${sessionId}`,
    );

    const session = {
      sessionId,
      gatewayId,
      identityPub,
      safetyNumber: expectedSafetyNumber,
      expiresAtMs: Date.parse(expiresAt) || (Date.now() + 23 * 60 * 60 * 1000),
      keys,
      rpcReqSeq: 0,
      rpcResWindow: new ReplayWindow64(),
    };
    activeSession = session;
    return session;
  }

  async function ensureSession() {
    if (activeSession && Date.now() + 30_000 < activeSession.expiresAtMs) {
      return activeSession;
    }
    if (!handshakePromise) {
      handshakePromise = performHandshake().finally(() => {
        handshakePromise = null;
      });
    }
    return handshakePromise;
  }

  async function e2eeFetch(input, init = {}, retried = false) {
    if (!enabled) {
      return fetchImpl(input, init);
    }
    const urlString = typeof input === "string" ? input : input.url;
    const { pathname, pathWithSearch } = stripBasePath(urlString, basePath);
    if (isPlaintextAllowedPath(pathname)) {
      return fetchImpl(input, init);
    }

    const session = await ensureSession();
    const method = String(init.method || "GET").toUpperCase();
    const headers = normalizeHeadersToRecord(init.headers);
    const bodyBase64 = await encodeRequestBody(init.body, headers);

    session.rpcReqSeq += 1;
    const seq = session.rpcReqSeq;
    const aad = buildAad("rpc-req", gatewayId, session.sessionId, seq);
    const innerPlaintext = textEncoder.encode(JSON.stringify({
      method,
      path: pathWithSearch,
      headers,
      bodyBase64,
    }));
    const ciphertext = new Uint8Array(await cryptoImpl.subtle.encrypt(
      { name: "AES-GCM", iv: buildIv(session.keys.c2gIvSalt, seq), additionalData: aad },
      session.keys.c2gKey,
      innerPlaintext,
    ));

    const outerResponse = await fetchImpl(`${basePath}/e2ee/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        version: PROTOCOL_VERSION,
        sessionId: session.sessionId,
        seq,
        ciphertextBase64: bytesToBase64(ciphertext),
      }),
      signal: init.signal,
    });

    if (outerResponse.status === 401 && !retried) {
      const errBody = await outerResponse.clone().json().catch(() => ({}));
      if (errBody.error === "e2ee_session_expired") {
        invalidateSession(session.sessionId);
        return e2eeFetch(input, init, true);
      }
    }

    if (!outerResponse.ok) {
      return outerResponse;
    }

    const envelope = await outerResponse.json();
    if (
      envelope.version !== PROTOCOL_VERSION
      || envelope.sessionId !== session.sessionId
      || !session.rpcResWindow.canAccept(envelope.seq)
      || typeof envelope.ciphertextBase64 !== "string"
    ) {
      throw new Error("收到无效或重放的加密响应信封。");
    }

    const resAad = buildAad("rpc-res", gatewayId, session.sessionId, envelope.seq);
    const decryptedBytes = new Uint8Array(await cryptoImpl.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: buildIv(session.keys.g2cIvSalt, envelope.seq),
        additionalData: resAad,
      },
      session.keys.g2cKey,
      base64ToBytes(envelope.ciphertextBase64),
    ));
    session.rpcResWindow.commit(envelope.seq);

    const innerResponse = JSON.parse(textDecoder.decode(decryptedBytes));
    const status = Number(innerResponse.statusCode) || 200;
    const responseHeaders = new Headers(innerResponse.headers || {});
    const responseBody = NO_BODY_STATUSES.has(status)
      ? null
      : base64ToBytes(innerResponse.bodyBase64 || "");
    return new Response(responseBody, { status, headers: responseHeaders });
  }

  function createWebSocket(wsUrl) {
    if (!enabled) {
      return new WebSocketImpl(wsUrl);
    }
    const { pathWithSearch, parsed } = stripBasePath(wsUrl, basePath);
    const protocol = parsed.protocol === "wss:" ? "wss:" : "ws:";
    const wsOrigin = `${protocol}//${parsed.host}`;
    return new E2eeRelayWebSocket({
      wsOrigin,
      basePath,
      innerPath: pathWithSearch,
      gatewayId,
      ensureSession,
      invalidateSession,
      WebSocketImpl,
      cryptoImpl,
    });
  }

  return {
    enabled,
    gatewayId,
    fetch: e2eeFetch,
    createWebSocket,
    ensureSession,
    pinPublicKey,
    getActiveSafetyNumber: () => activeSession?.safetyNumber || readPinnedKey(storage, gatewayId)?.safetyNumber || "",
  };
}

class E2eeRelayWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  constructor({
    wsOrigin,
    basePath,
    innerPath,
    gatewayId,
    ensureSession,
    invalidateSession,
    WebSocketImpl,
    cryptoImpl,
  }) {
    super();
    this.CONNECTING = 0;
    this.OPEN = 1;
    this.CLOSING = 2;
    this.CLOSED = 3;
    this.readyState = 0;
    this.url = `${wsOrigin}${basePath}${innerPath}`;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;

    this._wsOrigin = wsOrigin;
    this._basePath = basePath;
    this._innerPath = innerPath;
    this._gatewayId = gatewayId;
    this._ensureSession = ensureSession;
    this._invalidateSession = invalidateSession;
    this._WebSocketImpl = WebSocketImpl;
    this._cryptoImpl = cryptoImpl;
    this._rawSocket = null;
    this._streamKeys = null;
    this._sessionId = "";
    this._streamNonce = "";
    this._outSeq = 0;
    this._inSeq = 0;
    this._closed = false;
    this._pendingSends = [];
    this._sendChain = Promise.resolve();
    this._recvChain = Promise.resolve();
    this._remoteCloseInfo = null;

    void this._connect();
  }

  async _connect() {
    let session;
    try {
      session = await this._ensureSession();
    } catch (error) {
      this._emitError(error);
      this._finishClose(1008, "e2ee_handshake_failed");
      return;
    }
    if (this._closed) return;

    this._sessionId = session.sessionId;
    const streamNonceBytes = new Uint8Array(16);
    this._cryptoImpl.getRandomValues(streamNonceBytes);
    this._streamNonce = bytesToBase64Url(streamNonceBytes);

    const ikm = new Uint8Array(64);
    ikm.set(session.keys.c2gRaw, 0);
    ikm.set(session.keys.g2cRaw, 32);
    this._streamKeys = await deriveKeyBlock(
      this._cryptoImpl.subtle,
      ikm,
      streamNonceBytes,
      `${PROTOCOL_TAG}|ws-keys|${this._gatewayId}|${session.sessionId}`,
    );
    if (this._closed) return;

    const outerUrl = `${this._wsOrigin}${this._basePath}/e2ee/ws?sessionId=${encodeURIComponent(session.sessionId)}&streamNonce=${encodeURIComponent(this._streamNonce)}`;
    const rawSocket = new this._WebSocketImpl(outerUrl);
    this._rawSocket = rawSocket;

    rawSocket.addEventListener("open", () => {
      if (this._closed) {
        rawSocket.close(1000, "client_closed");
        return;
      }
      this._enqueueEncryptedSend({
        type: "open",
        path: this._innerPath,
        headers: {},
      });
    });

    rawSocket.addEventListener("message", (event) => {
      this._recvChain = this._recvChain
        .then(() => this._handleOuterMessage(event.data))
        .catch((error) => {
          this._emitError(error);
          this.close(1008, "e2ee_ws_decrypt_failed");
        });
    });

    rawSocket.addEventListener("error", (event) => {
      this._emitError(event);
    });

    rawSocket.addEventListener("close", (event) => {
      if (event.code === 4401) {
        this._invalidateSession(this._sessionId);
      }
      const closeCode = this._remoteCloseInfo?.code ?? event.code ?? 1006;
      const closeReason = this._remoteCloseInfo?.reason ?? event.reason ?? "";
      this._finishClose(closeCode, closeReason);
    });
  }

  send(data) {
    if (this._closed || this.readyState === 2 || this.readyState === 3) {
      return;
    }
    if (this.readyState !== 1) {
      this._pendingSends.push(data);
      return;
    }
    this._sendPayload(data);
  }

  close(code = 1000, reason = "") {
    if (this._closed) return;
    this._closed = true;
    this.readyState = 2;
    const raw = this._rawSocket;
    if (raw && raw.readyState === 1 && this._streamKeys) {
      this._enqueueEncryptedSend({ type: "close", code, reason });
      this._sendChain.finally(() => {
        try {
          raw.close(1000, "e2ee_stream_closed");
        } catch {
          // 忽略底层关闭异常。
        }
      });
    } else if (raw) {
      try {
        raw.close(1000, "client_closed");
      } catch {
        // 忽略底层关闭异常。
      }
    } else {
      this._finishClose(code, reason);
    }
  }

  _sendPayload(data) {
    if (typeof data === "string") {
      this._enqueueEncryptedSend({
        type: "data",
        binary: false,
        dataBase64: bytesToBase64(textEncoder.encode(data)),
      });
      return;
    }
    if (data instanceof ArrayBuffer) {
      this._enqueueEncryptedSend({
        type: "data",
        binary: true,
        dataBase64: bytesToBase64(new Uint8Array(data)),
      });
      return;
    }
    if (ArrayBuffer.isView(data)) {
      this._enqueueEncryptedSend({
        type: "data",
        binary: true,
        dataBase64: bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
      });
    }
  }

  _enqueueEncryptedSend(payload) {
    this._sendChain = this._sendChain.then(async () => {
      const raw = this._rawSocket;
      if (!raw || raw.readyState !== 1 || !this._streamKeys) return;
      this._outSeq += 1;
      const seq = this._outSeq;
      const aad = buildAad("ws-c2g", this._gatewayId, this._sessionId, seq, this._streamNonce);
      const ciphertext = new Uint8Array(await this._cryptoImpl.subtle.encrypt(
        { name: "AES-GCM", iv: buildIv(this._streamKeys.c2gIvSalt, seq), additionalData: aad },
        this._streamKeys.c2gKey,
        textEncoder.encode(JSON.stringify(payload)),
      ));
      raw.send(JSON.stringify({
        seq,
        ciphertextBase64: bytesToBase64(ciphertext),
      }));
    }).catch((error) => {
      this._emitError(error);
    });
  }

  async _handleOuterMessage(rawData) {
    if (this._closed || !this._streamKeys) return;
    const text = typeof rawData === "string"
      ? rawData
      : rawData instanceof ArrayBuffer
        ? textDecoder.decode(new Uint8Array(rawData))
        : typeof Blob !== "undefined" && rawData instanceof Blob
          ? await rawData.text()
          : String(rawData);
    const outer = JSON.parse(text);
    if (outer.seq !== this._inSeq + 1 || typeof outer.ciphertextBase64 !== "string") {
      throw new Error("e2ee_ws_replay_or_invalid");
    }
    const aad = buildAad("ws-g2c", this._gatewayId, this._sessionId, outer.seq, this._streamNonce);
    const plaintextBytes = new Uint8Array(await this._cryptoImpl.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: buildIv(this._streamKeys.g2cIvSalt, outer.seq),
        additionalData: aad,
      },
      this._streamKeys.g2cKey,
      base64ToBytes(outer.ciphertextBase64),
    ));
    this._inSeq = outer.seq;
    const message = JSON.parse(textDecoder.decode(plaintextBytes));
    if (message.type === "ready") {
      if (this.readyState === 0) {
        this.readyState = 1;
        const openEvent = new Event("open");
        this.dispatchEvent(openEvent);
        this.onopen?.(openEvent);
        const queued = this._pendingSends.splice(0);
        for (const item of queued) {
          this._sendPayload(item);
        }
      }
      return;
    }
    if (message.type === "data") {
      const bytes = base64ToBytes(message.dataBase64 || "");
      const data = message.binary ? bytes.buffer : textDecoder.decode(bytes);
      const msgEvent = new MessageEvent("message", { data });
      this.dispatchEvent(msgEvent);
      this.onmessage?.(msgEvent);
      return;
    }
    if (message.type === "close") {
      this._remoteCloseInfo = {
        code: Number(message.code) || 1000,
        reason: String(message.reason || ""),
      };
    }
  }

  _emitError(error) {
    const event = typeof ErrorEvent === "function"
      ? new ErrorEvent("error", { error, message: error?.message || "E2EE WebSocket error" })
      : new Event("error");
    this.dispatchEvent(event);
    this.onerror?.(event);
  }

  _finishClose(code, reason) {
    if (this.readyState === 3) return;
    this._closed = true;
    this.readyState = 3;
    const closeEvent = typeof CloseEvent === "function"
      ? new CloseEvent("close", { code, reason })
      : Object.assign(new Event("close"), { code, reason });
    this.dispatchEvent(closeEvent);
    this.onclose?.(closeEvent);
  }
}

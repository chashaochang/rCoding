export const CONSOLE_SOUND_ENABLED_KEY = "rcodingConsoleSoundEnabled";
const MAX_SOUND_EVENT_KEYS = 300;
// 看板 audio.c 在 48 kHz 下用 200 帧做线性淡入淡出；浏览器按相同时长调度。
const SOUND_FADE_SECONDS = 200 / 48000;

export const CONSOLE_SOUND_VOICES = Object.freeze([
  Object.freeze({ type: "sine", peakGain: 0.14, detune: 0 }),
]);

function freezeSoundProfile(notes) {
  return Object.freeze({
    notes: Object.freeze(notes.map((note) => Object.freeze(note))),
  });
}

export const CONSOLE_SOUND_PROFILES = Object.freeze({
  start: freezeSoundProfile([
    { frequency: 440, offset: 0, duration: 0.09 },
    { frequency: 660, offset: 0.09, duration: 0.09 },
    { frequency: 880, offset: 0.18, duration: 0.09 },
  ]),
  complete: freezeSoundProfile([
    { frequency: 1200, offset: 0, duration: 0.05 },
  ]),
  approval: freezeSoundProfile([
    { frequency: 880, offset: 0, duration: 0.08 },
    { frequency: 1100, offset: 0.12, duration: 0.08 },
  ]),
});

export function soundKindForSessionEvent(event) {
  if (event?.type === "session-started") {
    return "start";
  }
  if (event?.type === "session-finished") {
    return "complete";
  }
  if (event?.type === "approval-requested") {
    return "approval";
  }
  return "";
}

export function sessionSoundEventKey(event) {
  if (typeof event?.key === "string" && event.key.trim()) {
    return event.key.trim();
  }
  const sessionId = String(event?.sessionId || event?.payload?.sessionId || "").trim();
  const entityId = event?.payload?.approval?.id
    || event?.payload?.request?.id
    || event?.requestId
    || event?.timestamp
    || "";
  if (!sessionId || !event?.type || !entityId) {
    return "";
  }
  return `${sessionId}:${event.type}:${entityId}`;
}

function storageEnabled(storage) {
  try {
    return storage?.getItem?.(CONSOLE_SOUND_ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

function saveEnabled(storage, enabled) {
  try {
    storage?.setItem?.(CONSOLE_SOUND_ENABLED_KEY, enabled ? "true" : "false");
  } catch {
    // 存储不可用时仅保留当前页面偏好。
  }
}

export function createConsoleSoundController(globalScope = globalThis) {
  const storage = globalScope.localStorage;
  const seenKeys = new Set();
  let enabled = storageEnabled(storage);
  let context = null;

  async function ensureContext() {
    const AudioContextClass = globalScope.AudioContext || globalScope.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error("audio_not_supported");
    }
    context ||= new AudioContextClass();
    if (context.state === "suspended") {
      await context.resume();
    }
    return context;
  }

  async function play(kind) {
    const audioContext = await ensureContext();
    const now = audioContext.currentTime;
    const profile = CONSOLE_SOUND_PROFILES[kind];
    if (!profile) {
      return;
    }
    for (const note of profile.notes) {
      const noteStart = now + note.offset;
      const noteEnd = noteStart + note.duration;
      for (const voice of CONSOLE_SOUND_VOICES) {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = voice.type;
        oscillator.frequency.setValueAtTime(note.frequency, noteStart);
        oscillator.detune?.setValueAtTime(voice.detune, noteStart);
        gain.gain.setValueAtTime(0, noteStart);
        gain.gain.linearRampToValueAtTime(voice.peakGain, noteStart + SOUND_FADE_SECONDS);
        gain.gain.setValueAtTime(voice.peakGain, noteEnd - SOUND_FADE_SECONDS);
        gain.gain.linearRampToValueAtTime(0, noteEnd);
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(noteStart);
        oscillator.stop(noteEnd);
      }
    }
  }

  function remember(key) {
    if (!key || seenKeys.has(key)) {
      return false;
    }
    seenKeys.add(key);
    while (seenKeys.size > MAX_SOUND_EVENT_KEYS) {
      seenKeys.delete(seenKeys.values().next().value);
    }
    return true;
  }

  return {
    get enabled() {
      return enabled;
    },
    async setEnabled(nextEnabled, preview = true) {
      enabled = Boolean(nextEnabled);
      if (!enabled) {
        saveEnabled(storage, false);
        return true;
      }
      try {
        await ensureContext();
        if (preview) {
          await play("complete");
        }
        saveEnabled(storage, true);
        return true;
      } catch {
        enabled = false;
        saveEnabled(storage, false);
        return false;
      }
    },
    async notify(event, options = {}) {
      const kind = soundKindForSessionEvent(event);
      const key = sessionSoundEventKey(event);
      if (!enabled || options.replay || !kind || !remember(key)) {
        return false;
      }
      try {
        await play(kind);
        return true;
      } catch {
        enabled = false;
        saveEnabled(storage, false);
        return false;
      }
    },
  };
}

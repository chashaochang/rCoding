import crypto from "node:crypto";

const CAPTCHA_TTL_MS = 5 * 60 * 1000;
const CAPTCHA_MAX_ENTRIES = 512;

export interface CaptchaChallenge {
  captchaId: string;
  imageSvg: string;
  expiresInSeconds: number;
}

interface StoredCaptcha {
  salt: string;
  answerHash: string;
  expiresAt: number;
}

interface ArithmeticCaptcha {
  left: number;
  operator: "+" | "-";
  right: number;
  answer: string;
}

export class CaptchaStore {
  private readonly challenges = new Map<string, StoredCaptcha>();

  createChallenge(now = new Date()): CaptchaChallenge {
    this.cleanup(now);

    const captchaId = crypto.randomUUID();
    const arithmetic = generateArithmeticCaptcha();
    const salt = crypto.randomBytes(12).toString("hex");
    const expiresAt = now.getTime() + CAPTCHA_TTL_MS;

    // 只保存加盐 hash，不在内存里保留验证码明文，降低进程快照泄漏后的风险。
    this.challenges.set(captchaId, {
      salt,
      answerHash: hashAnswer(arithmetic.answer, salt),
      expiresAt,
    });

    return {
      captchaId,
      imageSvg: buildCaptchaSvg(arithmetic),
      expiresInSeconds: Math.round(CAPTCHA_TTL_MS / 1000),
    };
  }

  verify(captchaId: string | undefined, answer: string | undefined, now = new Date()): boolean {
    if (!captchaId || !answer) {
      return false;
    }

    this.cleanup(now);
    const challenge = this.challenges.get(captchaId);
    if (!challenge) {
      return false;
    }

    if (challenge.expiresAt <= now.getTime()) {
      this.challenges.delete(captchaId);
      return false;
    }

    // 答案空间只有 10 种，每张题目校验一次后立即消费，避免重复枚举答案。
    this.challenges.delete(captchaId);
    const actualHash = hashAnswer(answer, challenge.salt);
    return crypto.timingSafeEqual(
      Buffer.from(actualHash, "hex"),
      Buffer.from(challenge.answerHash, "hex"),
    );
  }

  private cleanup(now = new Date()): void {
    for (const [captchaId, challenge] of this.challenges.entries()) {
      if (challenge.expiresAt <= now.getTime()) {
        this.challenges.delete(captchaId);
      }
    }

    if (this.challenges.size <= CAPTCHA_MAX_ENTRIES) {
      return;
    }

    const sorted = [...this.challenges.entries()].sort((left, right) => left[1].expiresAt - right[1].expiresAt);
    for (const [captchaId] of sorted.slice(0, this.challenges.size - CAPTCHA_MAX_ENTRIES)) {
      this.challenges.delete(captchaId);
    }
  }
}

function generateArithmeticCaptcha(): ArithmeticCaptcha {
  const operator = crypto.randomInt(2) === 0 ? "+" : "-";
  const left = crypto.randomInt(10);
  const right = operator === "+"
    ? crypto.randomInt(10 - left)
    : crypto.randomInt(left + 1);
  const answer = operator === "+" ? left + right : left - right;
  return { left, operator, right, answer: String(answer) };
}

function normalizeAnswer(value: string): string {
  return value.trim().replace(/\s+/g, "");
}

function hashAnswer(answer: string, salt: string): string {
  return crypto.createHash("sha256").update(`${salt}:${normalizeAnswer(answer)}`).digest("hex");
}

function buildCaptchaSvg(arithmetic: ArithmeticCaptcha): string {
  const expression = `${arithmetic.left} ${arithmetic.operator} ${arithmetic.right} = ?`;
  const noiseLines = Array.from({ length: 2 }, (_, index) => {
    const x1 = 14 + index * 58;
    const y1 = 15 + index * 22;
    const x2 = 166 - index * 38;
    const y2 = 39 - index * 18;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-opacity="0.22" stroke-width="1"/>`;
  }).join("");

  const dots = Array.from({ length: 8 }, (_, index) => {
    const x = 10 + (index * 23) % 160;
    const y = 8 + (index * 17) % 40;
    return `<circle cx="${x}" cy="${y}" r="${0.6 + (index % 2) * 0.2}" fill="#64748b" fill-opacity="0.2"/>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="56" viewBox="0 0 180 56" role="img" aria-label="算术验证码：${escapeXml(expression)}">
  ${noiseLines}
  ${dots}
  <path class="captcha-signal" d="M6 35 C 28 16, 49 47, 74 28 S 122 45, 174 18" fill="none" stroke="#334155" stroke-opacity="0.34" stroke-width="1.6" stroke-linecap="round"/>
  <text class="captcha-expression" x="90" y="38" fill="#1f2937" font-size="24" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, monospace" text-anchor="middle">${escapeXml(expression)}</text>
</svg>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

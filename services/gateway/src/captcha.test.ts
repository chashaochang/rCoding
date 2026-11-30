import assert from "node:assert/strict";
import test from "node:test";
import { CaptchaStore } from "./captcha.js";

function arithmeticFromSvg(svg: string): { answer: string; operator: "+" | "-" } {
  const match = svg.match(/class="captcha-expression"[^>]*>([0-9]) ([+-]) ([0-9]) = \?<\/text>/);
  assert.ok(match);
  const left = Number(match[1]);
  const operator = match[2] as "+" | "-";
  const right = Number(match[3]);
  const answer = operator === "+" ? left + right : left - right;
  assert.ok(answer >= 0 && answer <= 9);
  return { answer: String(answer), operator };
}

test("CaptchaStore 生成答案为单个数字的加减法验证码", () => {
  const store = new CaptchaStore();
  const now = new Date("2026-06-04T00:00:00.000Z");

  for (let index = 0; index < 64; index += 1) {
    const challenge = store.createChallenge(now);
    const arithmetic = arithmeticFromSvg(challenge.imageSvg);

    assert.equal(arithmetic.answer.length, 1);
    assert.match(challenge.captchaId, /^[0-9a-f-]{36}$/);
    assert.doesNotMatch(challenge.imageSvg, /linearGradient|data-answer/);
    assert.match(challenge.imageSvg, /ui-monospace/);
    assert.match(challenge.imageSvg, /class="captcha-signal"/);
    assert.equal(store.verify(challenge.captchaId, arithmetic.answer, new Date("2026-06-04T00:01:00.000Z")), true);
    assert.equal(store.verify(challenge.captchaId, arithmetic.answer, new Date("2026-06-04T00:01:01.000Z")), false);
  }
});

test("CaptchaStore 错误答案也会立即消费算术验证码", () => {
  const store = new CaptchaStore();
  const challenge = store.createChallenge(new Date("2026-06-04T00:00:00.000Z"));
  const { answer } = arithmeticFromSvg(challenge.imageSvg);
  const wrongAnswer = String((Number(answer) + 1) % 10);

  assert.equal(store.verify(challenge.captchaId, wrongAnswer, new Date("2026-06-04T00:01:00.000Z")), false);
  assert.equal(store.verify(challenge.captchaId, answer, new Date("2026-06-04T00:01:01.000Z")), false);
});

test("CaptchaStore 过期验证码不可使用", () => {
  const store = new CaptchaStore();
  const challenge = store.createChallenge(new Date("2026-06-04T00:00:00.000Z"));
  const { answer } = arithmeticFromSvg(challenge.imageSvg);

  assert.equal(store.verify(challenge.captchaId, answer, new Date("2026-06-04T00:06:00.000Z")), false);
});

import assert from "node:assert/strict";
import test from "node:test";
import { parseAsyncQuestions, parseRpcQuestions, validateInputAnswers, buildInputAnswerPrompt } from "./structured-input.js";

test("结构化问题支持无选项、多行与稳定题号，普通问句不误判", () => {
  const item = { delivery: "async", questions: [
    { title: "第一行\n第二行", options: ["电脑", "手机"] }, { title: "补充说明", options: null },
  ] };
  const questions = parseAsyncQuestions(item)!;
  assert.deepEqual(questions.map((q) => q.id), ["q1", "q2"]);
  assert.equal(questions[0].question, "第一行\n第二行");
  assert.equal(questions[1].options.length, 0);
  assert.equal(parseAsyncQuestions({ text: "选哪个好？\n- A\n- B" }), undefined);
  assert.equal(parseAsyncQuestions({ delivery: "async", questions: [] }), undefined);
});

test("超限或畸形问题整份回退，不能静默裁掉选项", () => {
  assert.equal(parseAsyncQuestions({ delivery: "async", questions: Array(33).fill({ title: "题目" }) }), undefined);
  assert.equal(parseAsyncQuestions({ delivery: "async", questions: [{ title: "题目", options: Array(65).fill("选项") }] }), undefined);
  assert.equal(parseAsyncQuestions({ delivery: "async", questions: [{ title: "长".repeat(128 * 1024) }] }), undefined);
  assert.equal(parseAsyncQuestions({ delivery: "async", questions: [null] }), undefined);
  assert.equal(parseRpcQuestions([{ id: "x", question: "题目" }, { id: "x", question: "重复" }]), undefined);
});

test("每题必须回答或明确跳过，拒绝未知题号、非字符串和全空提交", () => {
  const questions = parseAsyncQuestions({ delivery: "async", questions: [{ title: "平台" }, { title: "备注" }] })!;
  assert.throws(() => validateInputAnswers(questions, { q1: ["电脑"] }, []));
  assert.throws(() => validateInputAnswers(questions, { q1: [7] }, ["q2"]));
  assert.throws(() => validateInputAnswers(questions, { q1: [" "], q2: [] }, []));
  assert.throws(() => validateInputAnswers(questions, { q1: ["a"], injected: ["b"] }, ["q2"]));
  const result = validateInputAnswers(questions, { q1: ["  电脑  "] }, ["q2"]);
  assert.deepEqual(result.answers, { q1: ["电脑"] });
  assert.match(buildInputAnswerPrompt(questions, result.answers, result.skippedQuestionIds), /平台\n电脑/);
  assert.match(buildInputAnswerPrompt(questions, result.answers, result.skippedQuestionIds), /备注\n暂不回答/);
});


test("显式全跳过可提交，但空白或同时回答跳过仍拒绝", () => {
  const questions = parseAsyncQuestions({ delivery: "async", questions: [{ title: "平台" }, { title: "备注" }] })!;
  assert.deepEqual(validateInputAnswers(questions, {}, ["q1", "q2"]), {
    answers: {}, skippedQuestionIds: ["q1", "q2"],
  });
  assert.match(buildInputAnswerPrompt(questions, {}, ["q1", "q2"]), /平台\n暂不回答/);
  assert.throws(() => validateInputAnswers(questions, {}, []));
  assert.throws(() => validateInputAnswers(questions, {}, ["q1"]));
  assert.throws(() => validateInputAnswers(questions, { q1: ["电脑"] }, ["q1", "q2"]));
});

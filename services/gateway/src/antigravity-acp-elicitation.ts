import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  ElicitationPropertySchema,
  EnumOption,
} from "@agentclientprotocol/sdk";
import type { InputRequestOption, InputRequestQuestion } from "./input-request.js";
import {
  InputRequestError,
  MAX_INPUT_BYTES,
  MAX_INPUT_OPTIONS,
  MAX_INPUT_QUESTIONS,
  parseRpcQuestions,
  validateInputAnswers,
} from "./structured-input.js";

const MAX_SCHEMA_PROPERTIES = MAX_INPUT_QUESTIONS * 2;

export interface ParsedAntigravityField {
  id: string;
  key: string;
  kind: "single-enum" | "multi-enum" | "string" | "boolean" | "number" | "integer";
  otherFieldKey?: string;
  labelToConst?: Map<string, string>;
}

export interface ParsedAntigravityElicitation {
  summary: string;
  questions: InputRequestQuestion[];
  fields: ParsedAntigravityField[];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isPlainStringProperty(schema: ElicitationPropertySchema | undefined): boolean {
  if (!schema || schema.type !== "string") return false;
  const record = schema as Record<string, unknown>;
  return !Array.isArray(record.enum) && !Array.isArray(record.oneOf);
}

function parseEnumOptions(rawOptions: unknown): { options: InputRequestOption[]; labelToConst: Map<string, string> } | undefined {
  if (!Array.isArray(rawOptions) || rawOptions.length === 0 || rawOptions.length > MAX_INPUT_OPTIONS) {
    return undefined;
  }
  const options: InputRequestOption[] = [];
  const labelToConst = new Map<string, string>();
  const usedLabels = new Set<string>();

  for (const item of rawOptions) {
    if (typeof item === "string") {
      const value = item.trim();
      if (!value || usedLabels.has(value)) return undefined;
      usedLabels.add(value);
      options.push({ label: value, description: "" });
      labelToConst.set(value, item);
      continue;
    }
    const obj = asRecord(item) as EnumOption | undefined;
    const constValue = typeof obj?.const === "string" ? obj.const : undefined;
    const baseLabel = nonEmptyText(obj?.title) ?? nonEmptyText(constValue);
    if (!constValue || !baseLabel) return undefined;
    // 防止不同选项出现重名标题导致回传时无法区分 const 值。
    let label = baseLabel;
    if (usedLabels.has(label)) {
      label = `${baseLabel} (${constValue})`;
      if (usedLabels.has(label)) return undefined;
    }
    usedLabels.add(label);
    options.push({
      label,
      description: nonEmptyText(obj?.description) ?? "",
    });
    labelToConst.set(label, constValue);
  }
  return { options, labelToConst };
}

/**
 * 将 ACP `elicitation/create`（mode="form"）表单 schema 转换为 rCoding 统一结构化提问：
 * - 自动合并 Antigravity CLI 成对下发的 `<key>` 与 `<key>_other` 自由输入字段，避免拆成重复题目；
 * - 支持单选（oneOf / enum）、多选（array + anyOf / enum）、纯文本、布尔与数值字段；
 * - 严格限制字节数、题目数与选项数，超限直接返回 undefined 走取消回退。
 */
export function parseAntigravityElicitation(
  request: CreateElicitationRequest,
): ParsedAntigravityElicitation | undefined {
  if (!request || request.mode !== "form") return undefined;
  try {
    if (Buffer.byteLength(JSON.stringify(request), "utf8") > MAX_INPUT_BYTES) return undefined;
  } catch {
    return undefined;
  }

  const schema = asRecord((request as { requestedSchema?: unknown }).requestedSchema);
  const rawProperties = asRecord(schema?.properties);
  if (!rawProperties) return undefined;

  const entries = Object.entries(rawProperties);
  if (entries.length === 0 || entries.length > MAX_SCHEMA_PROPERTIES) return undefined;

  // 预先识别 `<key>_other` 伴随自由输入字段，合并进主问题并启用“自己填写”。
  const consumedOtherKeys = new Set<string>();
  const companionOtherByMainKey = new Map<string, string>();
  for (const [key, prop] of entries) {
    const otherKey = `${key}_other`;
    const otherProp = rawProperties[otherKey] as ElicitationPropertySchema | undefined;
    if (
      !key.endsWith("_other")
      && otherProp
      && isPlainStringProperty(otherProp)
      && prop
      && typeof prop === "object"
      && !isPlainStringProperty(prop as ElicitationPropertySchema)
    ) {
      consumedOtherKeys.add(otherKey);
      companionOtherByMainKey.set(key, otherKey);
    }
  }

  const rawQuestions: Array<Record<string, unknown>> = [];
  const fields: ParsedAntigravityField[] = [];

  for (const [key, value] of entries) {
    if (consumedOtherKeys.has(key)) continue;
    const prop = asRecord(value) as ElicitationPropertySchema | undefined;
    if (!prop || typeof prop.type !== "string") return undefined;
    if (fields.length >= MAX_INPUT_QUESTIONS) return undefined;

    const title = nonEmptyText((prop as { title?: unknown }).title);
    const description = nonEmptyText((prop as { description?: unknown }).description);
    const questionText = title ?? description ?? nonEmptyText(request.message) ?? key;
    const otherFieldKey = companionOtherByMainKey.get(key);

    if (prop.type === "string") {
      const record = prop as Record<string, unknown>;
      const rawChoice = Array.isArray(record.oneOf)
        ? record.oneOf
        : Array.isArray(record.enum)
          ? record.enum
          : undefined;
      if (rawChoice) {
        const parsedChoice = parseEnumOptions(rawChoice);
        if (!parsedChoice) return undefined;
        fields.push({
          id: key,
          key,
          kind: "single-enum",
          ...(otherFieldKey ? { otherFieldKey } : {}),
          labelToConst: parsedChoice.labelToConst,
        });
        rawQuestions.push({
          id: key,
          header: "",
          question: questionText,
          isOther: Boolean(otherFieldKey),
          isSecret: false,
          options: parsedChoice.options,
        });
      } else {
        fields.push({ id: key, key, kind: "string" });
        rawQuestions.push({
          id: key,
          header: "",
          question: questionText,
          isOther: true,
          isSecret: false,
          options: [],
        });
      }
      continue;
    }

    if (prop.type === "array") {
      const items = asRecord((prop as { items?: unknown }).items);
      const rawChoice = Array.isArray(items?.anyOf)
        ? items.anyOf
        : Array.isArray(items?.enum)
          ? items.enum
          : undefined;
      const parsedChoice = parseEnumOptions(rawChoice);
      if (!parsedChoice) return undefined;
      fields.push({
        id: key,
        key,
        kind: "multi-enum",
        ...(otherFieldKey ? { otherFieldKey } : {}),
        labelToConst: parsedChoice.labelToConst,
      });
      rawQuestions.push({
        id: key,
        header: "",
        question: questionText,
        isOther: Boolean(otherFieldKey),
        isSecret: false,
        multiSelect: true,
        options: parsedChoice.options,
      });
      continue;
    }

    if (prop.type === "boolean") {
      fields.push({ id: key, key, kind: "boolean" });
      rawQuestions.push({
        id: key,
        header: "",
        question: questionText,
        isOther: false,
        isSecret: false,
        options: [
          { label: "是", description: "" },
          { label: "否", description: "" },
        ],
      });
      continue;
    }

    if (prop.type === "number" || prop.type === "integer") {
      fields.push({ id: key, key, kind: prop.type });
      rawQuestions.push({
        id: key,
        header: "",
        question: questionText,
        isOther: true,
        isSecret: false,
        options: [],
      });
      continue;
    }

    return undefined;
  }

  const questions = parseRpcQuestions(rawQuestions);
  if (!questions || questions.length !== fields.length) return undefined;
  const summary = nonEmptyText(schema?.title)
    ?? questions[0]?.question
    ?? nonEmptyText(request.message)
    ?? "请补充回答";
  return { summary, questions, fields };
}

/**
 * 将用户在 Console/App 提交的回答映射回 ACP `CreateElicitationResponse`。
 * - 预设选项按 `labelToConst` 精准还原为原始 `const` 值；
 * - 自定义“自己填写”文本写入对应的 `<key>_other` 伴随字段；
 * - 用户取消提问返回 `{ action: "cancel" }`。
 */
export function buildAntigravityElicitationResponse(
  parsed: ParsedAntigravityElicitation,
  rawAnswers: unknown,
  rawSkipped: unknown,
  cancel: boolean,
): CreateElicitationResponse {
  if (cancel) {
    return { action: "cancel" };
  }

  const validated = validateInputAnswers(parsed.questions, rawAnswers, rawSkipped);
  const skipped = new Set(validated.skippedQuestionIds);
  const content: Record<string, string | number | boolean | string[]> = {};

  for (const field of parsed.fields) {
    if (skipped.has(field.id)) continue;
    const selected = validated.answers[field.id] ?? [];
    if (selected.length === 0) continue;

    if (field.kind === "single-enum") {
      const value = selected[0]!;
      const mapped = field.labelToConst?.get(value);
      if (mapped !== undefined) {
        content[field.key] = mapped;
      } else if (field.otherFieldKey) {
        content[field.otherFieldKey] = value;
      } else {
        content[field.key] = value;
      }
      continue;
    }

    if (field.kind === "multi-enum") {
      const consts: string[] = [];
      const custom: string[] = [];
      for (const item of selected) {
        const mapped = field.labelToConst?.get(item);
        if (mapped !== undefined) consts.push(mapped);
        else custom.push(item);
      }
      if (consts.length > 0) {
        content[field.key] = consts;
      }
      if (custom.length > 0) {
        if (field.otherFieldKey) {
          content[field.otherFieldKey] = custom.join("\n");
        } else {
          content[field.key] = [...consts, ...custom];
        }
      }
      continue;
    }

    if (field.kind === "string") {
      content[field.key] = selected[0]!;
      continue;
    }

    if (field.kind === "boolean") {
      const lowered = selected[0]!.toLowerCase();
      content[field.key] = selected[0] === "是" || lowered === "true" || lowered === "yes";
      continue;
    }

    const numeric = Number(selected[0]);
    if (!Number.isFinite(numeric) || (field.kind === "integer" && !Number.isInteger(numeric))) {
      throw new InputRequestError(
        "invalid_input_answers",
        field.kind === "integer" ? "请输入有效的整数回答" : "请输入有效的数字回答",
        400,
      );
    }
    content[field.key] = numeric;
  }

  return { action: "accept", content };
}

import { compileModelReasoningPolicy, modelPolicyEntryKey, type ModelReasoningPolicyDocument,
  type ModelReasoningPolicyEntry } from "./model-reasoning-policy-schema.js";

export type ModelReasoningPolicyKey = Pick<ModelReasoningPolicyEntry, "protocol" | "providerConfigId" | "model">;
export interface ModelReasoningPolicyState {
  policy: ModelReasoningPolicyDocument;
  builtinBaseline: ModelReasoningPolicyDocument;
  deletedModels: ModelReasoningPolicyKey[];
  maintainedModels: ModelReasoningPolicyKey[];
  maintainedFallback: boolean;
}
export const modelReasoningKey = (item: ModelReasoningPolicyKey) => modelPolicyEntryKey(item.protocol, item.model, item.providerConfigId);
const keyOf = (item: ModelReasoningPolicyKey): ModelReasoningPolicyKey => ({
  protocol: item.protocol,
  ...(item.providerConfigId !== undefined ? { providerConfigId: item.providerConfigId } : {}),
  model: item.model,
});
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function validateModelReasoningPolicyState(value: unknown): ModelReasoningPolicyState {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((key) => !["policy", "builtinBaseline", "deletedModels", "maintainedModels", "maintainedFallback"].includes(key))) {
    throw new Error("model_reasoning_policy_state_invalid");
  }
  const state = value as Record<string, unknown>;
  const policy = compileModelReasoningPolicy(state.policy).document();
  const builtinBaseline = compileModelReasoningPolicy(state.builtinBaseline).document();
  const keys = (raw: unknown): ModelReasoningPolicyKey[] => {
    if (!Array.isArray(raw) || raw.some((item) => !item
      || typeof item !== "object" || Array.isArray(item)
      || Object.keys(item).some((key) => !["protocol", "providerConfigId", "model"].includes(key)))) {
      throw new Error("model_reasoning_policy_tracking_invalid");
    }
    // 复用型号、协议、Provider 实例 ID、容量和重复校验，维护标记没有第二套宽松格式。
    return compileModelReasoningPolicy({ schemaVersion: 1,
      fallback: { efforts: ["low", "medium", "high"] },
      models: raw.map((item) => ({ ...item, efforts: [] })),
    }).document().models.map((item) => keyOf(item));
  };
  const deletedModels = keys(state.deletedModels);
  const maintainedModels = keys(state.maintainedModels);
  const present = new Set(policy.models.map(modelReasoningKey));
  if (typeof state.maintainedFallback !== "boolean"
    || deletedModels.some((item) => present.has(modelReasoningKey(item)))
    || maintainedModels.some((item) => !present.has(modelReasoningKey(item)))) {
    throw new Error("model_reasoning_policy_tracking_invalid");
  }
  return { policy, builtinBaseline, deletedModels, maintainedModels, maintainedFallback: state.maintainedFallback };
}

/** 三方合并只更新未维护项；删除标记跨内置移除/重新引入保留，避免升级复活。 */
export function mergeModelReasoningPolicyUpgrade(
  state: ModelReasoningPolicyState,
  builtin: ModelReasoningPolicyDocument,
): ModelReasoningPolicyState {
  const baseline = new Map(state.builtinBaseline.models.map((item) => [modelReasoningKey(item), item]));
  const current = new Map(state.policy.models.map((item) => [modelReasoningKey(item), item]));
  const latest = new Map(builtin.models.map((item) => [modelReasoningKey(item), item]));
  const deleted = new Map(state.deletedModels.map((item) => [modelReasoningKey(item), keyOf(item)]));
  const maintained = new Map(state.maintainedModels.map((item) => [modelReasoningKey(item), keyOf(item)]));
  for (const [key, item] of baseline) if (!current.has(key)) deleted.set(key, keyOf(item));
  const models: ModelReasoningPolicyEntry[] = [];
  for (const [key, item] of current) {
    deleted.delete(key);
    // 人工意图持久化：即使新版内置恰好等于人工值，下一次升级仍不能覆盖。
    if (!baseline.has(key) || !equal(item, baseline.get(key))) maintained.set(key, keyOf(item));
    if (maintained.has(key)) models.push(item);
    else if (latest.has(key)) models.push(latest.get(key)!);
  }
  for (const [key, item] of latest) if (!current.has(key) && !deleted.has(key)) models.push(item);
  const maintainedFallback = state.maintainedFallback || !equal(state.policy.fallback, state.builtinBaseline.fallback);
  return validateModelReasoningPolicyState({
    policy: { schemaVersion: 1, models, fallback: maintainedFallback ? state.policy.fallback : builtin.fallback },
    builtinBaseline: builtin, deletedModels: [...deleted.values()],
    maintainedModels: [...maintained.values()], maintainedFallback,
  });
}

export function updateModelReasoningPolicyState(
  state: ModelReasoningPolicyState,
  policy: ModelReasoningPolicyDocument,
): ModelReasoningPolicyState {
  const keys = new Set(policy.models.map(modelReasoningKey));
  const deleted = new Map(state.deletedModels.map((item) => [modelReasoningKey(item), keyOf(item)]));
  const maintained = new Map(state.maintainedModels.map((item) => [modelReasoningKey(item), keyOf(item)]));
  const current = new Map(state.policy.models.map((item) => [modelReasoningKey(item), item]));
  for (const item of state.policy.models) if (!keys.has(modelReasoningKey(item))) {
    deleted.set(modelReasoningKey(item), keyOf(item));
    maintained.delete(modelReasoningKey(item));
  }
  for (const item of policy.models) {
    const key = modelReasoningKey(item);
    deleted.delete(key);
    if (!equal(item, current.get(key))) maintained.set(key, keyOf(item));
  }
  return validateModelReasoningPolicyState({ ...state, policy, deletedModels: [...deleted.values()],
    maintainedModels: [...maintained.values()],
    maintainedFallback: state.maintainedFallback || !equal(policy.fallback, state.policy.fallback) });
}

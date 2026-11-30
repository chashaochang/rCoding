import type { ModelReasoningPolicyStore } from "./model-reasoning-policy-store.js";

const messages: Record<string, string> = {
  model_reasoning_policy_revision_conflict: "配置已被更新，请重新加载后再保存。当前草稿未被覆盖。",
  model_reasoning_policy_disk_changed: "配置文件已被修改，请重新启动网关后再保存。",
  model_reasoning_policy_busy: "正在保存模型推理级别，请稍后重试。",
  model_reasoning_policy_default_invalid: "默认档位必须属于该型号的推理档位。",
  model_reasoning_policy_duplicate_invalid: "同一运行方式下不能重复添加相同模型名称。",
  model_reasoning_policy_efforts_invalid: "推理档位无效，请检查重复档位或运行方式的限制。",
};

export async function handleModelReasoningPolicyRoute(input: {
  method: string; pathname: string; authorized: boolean; readBody: () => Promise<unknown>;
}, store: ModelReasoningPolicyStore) {
  if (input.pathname !== "/model-reasoning-policy") return undefined;
  if (!input.authorized) return { statusCode: 401, body: { error: "unauthorized" } };
  if (input.method === "GET") return { statusCode: 200, body: store.snapshot() };
  if (input.method !== "PUT") return { statusCode: 405, body: { error: "method_not_allowed" } };
  try {
    const body = await input.readBody();
    if (!body || typeof body !== "object" || Array.isArray(body)
      || Object.keys(body).some((key) => !["revision", "policy"].includes(key))) throw new Error("model_reasoning_policy_request_invalid");
    const value = body as { revision?: unknown; policy?: unknown };
    if (typeof value.revision !== "string" || !/^[a-f0-9]{64}$/.test(value.revision)) throw new Error("model_reasoning_policy_request_invalid");
    return { statusCode: 200, body: await store.save({ revision: value.revision, policy: value.policy }) };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const conflict = ["model_reasoning_policy_revision_conflict", "model_reasoning_policy_disk_changed", "model_reasoning_policy_busy"].includes(code);
    const tooLarge = code === "request_body_too_large" || code === "model_reasoning_policy_size_invalid"
      || code === "model_reasoning_policy_file_too_large";
    const invalid = code.startsWith("model_reasoning_policy_") || code === "invalid_json_body";
    return { statusCode: conflict ? 409 : tooLarge ? 413 : invalid ? 400 : 500,
      body: { error: invalid || tooLarge ? code : "model_reasoning_policy_save_failed",
        message: messages[code] ?? (tooLarge ? "模型规则超出容量限制。"
          : invalid ? "模型规则无效，请检查型号、档位、默认值和 JSON 格式。" : "保存失败，当前配置未改变。请稍后重试。") } };
  }
}

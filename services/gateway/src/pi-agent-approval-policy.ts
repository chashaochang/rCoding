import type { ApprovalRequest, ApprovalRule } from "./approval.js";
import { approvalRuleScopeKey, deduplicateApprovalRules } from "./approval-dedupe.js";
import type { RemoteSession } from "./session.js";

function segment(value: string | undefined, limit: number): string | undefined {
  if (!value || value !== value.trim() || value.length > limit || /[\x00-\x1f\x7f]/.test(value)) return undefined;
  try { return encodeURIComponent(value); } catch { return undefined; }
}

/** 项目由共享规则仓库隔离；Pi 的规则类型只绑定 Provider 与工具，不随参数改变。 */
export function piApprovalMethod(providerId: string | undefined, toolName: string): string | undefined {
  const provider = segment(providerId, 256), tool = segment(toolName, 128);
  return provider && tool ? `pi-agent/provider/${provider}/tool/${tool}` : undefined;
}

const legacyMethod = /^pi-agent\/([^/]+)\/([a-f0-9]{64})$/;

/** 启动时线性迁移，只有保留了明确“总是允许”证据的旧精确规则才能转成工具规则。 */
export function migratePiApprovalRules(rules: ApprovalRule[], approvals: ApprovalRequest[], sessions: RemoteSession[]): {
  rules: ApprovalRule[]; changed: boolean; migrated: number;
} {
  const legacyKeys = new Set(rules.filter(rule => legacyMethod.test(rule.requestMethod)).map(approvalRuleScopeKey));
  if (!legacyKeys.size) return { rules, changed: false, migrated: 0 };
  const bindings = new Map(sessions.filter(s => s.provider === "pi-agent" && s.providerConfigId).map(s => [s.id, s]));
  const methods = new Map<string, string | null>();
  for (const approval of approvals) {
    const match = legacyMethod.exec(approval.requestMethod ?? "");
    const session = bindings.get(approval.sessionId);
    if (!match || !session || approval.status !== "approved"
      || approval.decisionNote !== "always-approved-for-workspace"
      || !approval.rawEvent || approval.rawEvent.length > 65536) continue;
    const key = approvalRuleScopeKey({ workspacePath: session.workspacePath, requestMethod: approval.requestMethod! });
    if (!legacyKeys.has(key)) continue;
    let event: Record<string, unknown>;
    try {
      const parsed = JSON.parse(approval.rawEvent);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      event = parsed;
    } catch { continue; }
    if (event.type !== "approval-requested" || event.sessionId !== session.id
      || event.providerSessionId !== approval.threadId || event.backendRequestId !== approval.backendRequestId
      || event.toolName !== match[1] || event.approvalScope !== match[2]
      || event.providerConfigId !== undefined && event.providerConfigId !== session.providerConfigId) continue;
    const method = piApprovalMethod(session.providerConfigId, match[1]!);
    if (!method) continue;
    // 同一个旧作用域若出现互相矛盾的绑定，保留原规则，不能选择任意一方扩大权限。
    methods.set(key, methods.has(key) && methods.get(key) !== method ? null : method);
  }
  let migrated = 0;
  const updated = rules.map(rule => {
    const method = methods.get(approvalRuleScopeKey(rule));
    if (!method) return rule;
    migrated++;
    return { ...rule, requestMethod: method };
  });
  return { rules: migrated ? deduplicateApprovalRules(updated).rules : rules, changed: migrated > 0, migrated };
}

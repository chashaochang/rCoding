import type { ApprovalRequest, ApprovalRule } from "./approval.js";
import { normalizeWorkspacePath } from "./workspace-path.js";

export function approvalRuleScopeKey(
  rule: Pick<ApprovalRule, "workspacePath" | "requestMethod">,
): string {
  return `${normalizeWorkspacePath(rule.workspacePath)}\u0000${rule.requestMethod ?? ""}`;
}

function approvalRuleInformationScore(rule: ApprovalRule): number {
  return Number(Boolean(rule.commandPreview?.trim()))
    + Number(Boolean(rule.commandFingerprint?.trim()));
}

function shouldPreferApprovalRule(candidate: ApprovalRule, current: ApprovalRule): boolean {
  const scoreDifference = approvalRuleInformationScore(candidate) - approvalRuleInformationScore(current);
  if (scoreDifference !== 0) {
    return scoreDifference > 0;
  }
  return (Date.parse(candidate.createdAt) || 0) >= (Date.parse(current.createdAt) || 0);
}

export function deduplicateApprovalRules(input: ApprovalRule[]): {
  rules: ApprovalRule[];
  changed: boolean;
} {
  const rulesByScope = new Map<string, ApprovalRule>();
  let changed = false;

  for (const rule of input) {
    const normalizedRule = {
      ...rule,
      workspacePath: normalizeWorkspacePath(rule.workspacePath),
    };
    const scopeKey = approvalRuleScopeKey(normalizedRule);
    const current = rulesByScope.get(scopeKey);
    if (!current || shouldPreferApprovalRule(normalizedRule, current)) {
      rulesByScope.set(scopeKey, normalizedRule);
    }
    changed ||= normalizedRule.workspacePath !== rule.workspacePath || current != null;
  }

  return {
    rules: [...rulesByScope.values()],
    changed: changed || rulesByScope.size !== input.length,
  };
}

export function approvalRequestStableKey(
  approval: Pick<ApprovalRequest, "sessionId" | "backendRequestId" | "threadId" | "turnId" | "itemId" | "requestMethod">,
): string | undefined {
  if (approval.backendRequestId !== undefined && approval.backendRequestId !== null) {
    return `${approval.sessionId}\u0000backend\u0000${String(approval.backendRequestId)}`;
  }

  if (!approval.threadId && !approval.turnId && !approval.itemId) {
    return undefined;
  }
  return [
    approval.sessionId,
    "context",
    approval.threadId ?? "",
    approval.turnId ?? "",
    approval.itemId ?? "",
    approval.requestMethod ?? "",
  ].join("\u0000");
}

function approvalRequestInformationScore(approval: ApprovalRequest): number {
  return [
    approval.summary,
    approval.reason,
    approval.command,
    approval.cwd,
    approval.sourceEventType,
    approval.rawEvent,
  ].reduce((score, value) => score + Number(Boolean(value?.trim())), 0);
}

function shouldPreferApprovalRequest(candidate: ApprovalRequest, current: ApprovalRequest): boolean {
  const scoreDifference = approvalRequestInformationScore(candidate) - approvalRequestInformationScore(current);
  if (scoreDifference !== 0) {
    return scoreDifference > 0;
  }
  return (Date.parse(candidate.createdAt) || 0) >= (Date.parse(current.createdAt) || 0);
}

export function deduplicatePendingApprovalRequests(input: ApprovalRequest[]): ApprovalRequest[] {
  const passthrough: ApprovalRequest[] = [];
  const pendingByKey = new Map<string, ApprovalRequest>();

  for (const approval of input) {
    if (approval.status !== "pending") {
      passthrough.push(approval);
      continue;
    }
    const stableKey = approvalRequestStableKey(approval);
    if (!stableKey) {
      passthrough.push(approval);
      continue;
    }
    const current = pendingByKey.get(stableKey);
    if (!current || shouldPreferApprovalRequest(approval, current)) {
      pendingByKey.set(stableKey, approval);
    }
  }

  return [...passthrough, ...pendingByKey.values()];
}

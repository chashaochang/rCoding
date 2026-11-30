const LEGACY_DECISIONS = ["approved", "always", "rejected"];

export function approvalPermissionMetadata(approval) {
  try {
    const raw = typeof approval?.rawEvent === "string" ? JSON.parse(approval.rawEvent) : approval?.rawEvent;
    const metadata = approval?.permissionMetadata;
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
      return metadata;
    }
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

export function allowedApprovalDecisions(approval) {
  if (approval?.status !== "pending") return [];
  const raw = approvalPermissionMetadata(approval).allowedDecisions;
  // 兼容旧 Provider，但显式空列表不回退成全部允许。
  return Array.isArray(raw) ? LEGACY_DECISIONS.filter((value) => raw.includes(value)) : LEGACY_DECISIONS;
}

export function appendPermissionDeniedNotice(container, denial, { el, t, onManage }) {
  if (!denial || typeof denial !== "object" || Array.isArray(denial)) return;
  const notice = el("div", "session-event-detail");
  notice.append(el("strong", "", t("未获授权")));
  if (denial.mode) notice.append(el("p", "", `${t("权限模式")}：${denial.mode}`));
  if (denial.reason) notice.append(el("pre", "", String(denial.reason)));
  const button = el("button", "ghost-button", t("处理权限"));
  button.type = "button";
  button.addEventListener("click", onManage);
  notice.append(button);
  container.append(notice);
}

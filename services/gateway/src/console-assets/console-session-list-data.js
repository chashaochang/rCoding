import { consoleSessionMatchesSearch } from "./console-session-pagination.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-agent-metrics-20261102-antigravity-20261121";

function sessionActivityTime(session) {
  const value = Date.parse(session?.lastUpdatedAt || session?.createdAt || "");
  return Number.isFinite(value) ? value : 0;
}

function newestSessionFirst(left, right) {
  return sessionActivityTime(right) - sessionActivityTime(left);
}

export function prepareConsoleSessionList(sessions, search = "") {
  const active = [];
  const hidden = [];
  const matchingHiddenItems = new Set();

  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || typeof session !== "object") {
      continue;
    }
    const matches = consoleSessionMatchesSearch(session, search);
    if (session.hiddenAt) {
      hidden.push(session);
      if (matches) {
        matchingHiddenItems.add(session);
      }
    } else if (matches) {
      active.push(session);
    }
  }

  active.sort(newestSessionFirst);
  hidden.sort(newestSessionFirst);
  return {
    active,
    hidden,
    matchingHidden: hidden.filter((session) => matchingHiddenItems.has(session)),
  };
}

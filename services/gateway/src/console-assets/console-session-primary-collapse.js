const SESSION_PRIMARY_COLLAPSED_KEY = "rcodingConsoleCollapsedSessionPrimarySections";
const SESSION_PRIMARY_KINDS = new Set(["conversation", "development"]);

function normalizedPrimaryKinds(value) {
  if (!Array.isArray(value)) {
    return new Set();
  }
  return new Set(value.filter((item) => SESSION_PRIMARY_KINDS.has(item)));
}

export function loadCollapsedSessionPrimarySections(storage) {
  try {
    return normalizedPrimaryKinds(JSON.parse(storage?.getItem?.(SESSION_PRIMARY_COLLAPSED_KEY) || "[]"));
  } catch {
    return new Set();
  }
}

export function saveCollapsedSessionPrimarySections(storage, collapsedSections) {
  try {
    storage?.setItem?.(
      SESSION_PRIMARY_COLLAPSED_KEY,
      JSON.stringify([...collapsedSections].filter((item) => SESSION_PRIMARY_KINDS.has(item))),
    );
  } catch {
    // 隐私模式或存储空间不足时只影响刷新后的折叠偏好。
  }
}

export function sessionPrimarySectionKind(section) {
  if (section?.querySelector?.(".session-primary-conversation-list")) {
    return "conversation";
  }
  if (section?.querySelector?.(".session-workspace-group")) {
    return "development";
  }
  return "";
}

export function applySessionPrimarySectionState(section, collapsedSections) {
  const kind = sessionPrimarySectionKind(section);
  const head = section?.querySelector?.(":scope > .session-primary-head");
  const body = section?.querySelector?.(":scope > .session-primary-body");
  if (!kind || !head || !body) {
    return "";
  }

  const bodyId = `sessionPrimaryBody-${kind}`;
  const collapsed = collapsedSections.has(kind);
  section.dataset.sessionPrimarySection = kind;
  section.classList.toggle("collapsed", collapsed);
  head.dataset.sessionPrimaryToggle = kind;
  head.setAttribute("role", "button");
  head.setAttribute("tabindex", "0");
  head.setAttribute("aria-expanded", collapsed ? "false" : "true");
  head.setAttribute("aria-controls", bodyId);
  body.id = bodyId;
  body.hidden = collapsed;
  return kind;
}

export function installSessionPrimaryCollapse({ document, storage, MutationObserver }) {
  const root = document?.getElementById?.("sessionList");
  if (!root || typeof MutationObserver !== "function") {
    return null;
  }

  const collapsedSections = loadCollapsedSessionPrimarySections(storage);
  let lastActiveSessionId = "";

  const enhance = () => {
    const activeSessionId = root.querySelector(
      ".session-list-row.active .session-list-card[data-session-id]",
    )?.dataset?.sessionId || "";
    if (activeSessionId && activeSessionId !== lastActiveSessionId) {
      const activeSection = root.querySelector(
        ".session-list-row.active",
      )?.closest?.(".session-primary-section");
      const activeKind = sessionPrimarySectionKind(activeSection);
      if (activeKind && collapsedSections.delete(activeKind)) {
        saveCollapsedSessionPrimarySections(storage, collapsedSections);
      }
    }
    lastActiveSessionId = activeSessionId;
    root.querySelectorAll(".session-primary-section").forEach((section) => {
      applySessionPrimarySectionState(section, collapsedSections);
    });
  };

  const toggle = (head) => {
    const section = head?.closest?.(".session-primary-section");
    const kind = sessionPrimarySectionKind(section);
    if (!kind) {
      return;
    }
    if (collapsedSections.has(kind)) {
      collapsedSections.delete(kind);
    } else {
      collapsedSections.add(kind);
    }
    saveCollapsedSessionPrimarySections(storage, collapsedSections);
    applySessionPrimarySectionState(section, collapsedSections);
  };

  root.addEventListener("click", (event) => {
    const head = event.target?.closest?.(".session-primary-head");
    if (head && root.contains(head)) {
      toggle(head);
    }
  });
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    const head = event.target?.closest?.(".session-primary-head");
    if (!head || !root.contains(head)) {
      return;
    }
    event.preventDefault();
    toggle(head);
  });

  const observer = new MutationObserver(enhance);
  observer.observe(root, { childList: true, subtree: true });
  enhance();
  return { disconnect: () => observer.disconnect(), enhance };
}

if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
  installSessionPrimaryCollapse({
    document,
    storage: globalThis.localStorage,
    MutationObserver,
  });
}

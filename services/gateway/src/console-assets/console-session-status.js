import { sessionPixelAvatarCells } from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";


const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const GRID_SIZE = 5;
const PIXEL_SIZE = 2;
const PIXEL_STEP = 3;
const PIXEL_OFFSET = 2;

function cellsFromCoordinates(coordinates) {
  const cells = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => false);
  for (const [x, y] of coordinates) {
    cells[y * GRID_SIZE + x] = true;
  }
  return Object.freeze(cells);
}

const EMPTY_CELLS = Object.freeze(Array.from({ length: GRID_SIZE * GRID_SIZE }, () => false));
const FAILED_CELLS = cellsFromCoordinates([
  [0, 0], [4, 0],
  [1, 1], [3, 1],
  [2, 2],
  [1, 3], [3, 3],
  [0, 4], [4, 4],
]);
const INTERRUPTED_CELLS = cellsFromCoordinates([
  [1, 0], [3, 0],
  [1, 1], [3, 1],
  [1, 2], [3, 2],
  [1, 3], [3, 3],
  [1, 4], [3, 4],
]);

export function sessionPixelStatusKind(status) {
  switch (String(status || "").trim().toLowerCase().replaceAll("_", "-")) {
    case "running":
    case "starting":
      return "running";
    case "waiting-approval":
    case "waiting-input":
    case "pending":
      return "waiting";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "interrupted";
    default:
      return "unknown";
  }
}

export function sessionPixelStatusCells(kind, seed = "") {
  if (kind === "failed") {
    return FAILED_CELLS;
  }
  if (kind === "interrupted") {
    return INTERRUPTED_CELLS;
  }
  if (kind === "completed") {
    return EMPTY_CELLS;
  }
  // 与 Subagent 头像共用纯函数：会话 ID 相同，刷新或实时重绘后的图案也相同。
  return sessionPixelAvatarCells(seed);
}

function pixelPath(cells) {
  const segments = [];
  for (let index = 0; index < cells.length; index += 1) {
    if (!cells[index]) {
      continue;
    }
    const x = PIXEL_OFFSET + (index % GRID_SIZE) * PIXEL_STEP;
    const y = PIXEL_OFFSET + Math.floor(index / GRID_SIZE) * PIXEL_STEP;
    segments.push(`M${x} ${y}h${PIXEL_SIZE}v${PIXEL_SIZE}h-${PIXEL_SIZE}z`);
  }
  return segments.join("");
}

export function renderSessionPixelStatus(document, status, seed = "", extraClass = "") {
  const kind = sessionPixelStatusKind(status);
  if (kind === "completed") {
    return null;
  }

  const indicator = document.createElement("span");
  indicator.className = [
    "session-pixel-status",
    `is-${kind}`,
    kind === "running" ? "is-rotating" : "",
    extraClass,
  ].filter(Boolean).join(" ");
  indicator.setAttribute("aria-hidden", "true");

  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("shape-rendering", "crispEdges");

  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("class", "session-pixel-status-shape");
  path.setAttribute("d", pixelPath(sessionPixelStatusCells(kind, seed)));
  svg.append(path);
  indicator.append(svg);
  return indicator;
}

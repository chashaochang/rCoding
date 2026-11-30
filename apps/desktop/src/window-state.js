export const MIN_WINDOW_WIDTH = 720;
export const MIN_WINDOW_HEIGHT = 680;
export const DEFAULT_WINDOW_WIDTH = 1440;
export const DEFAULT_WINDOW_HEIGHT = 900;

const MAX_WINDOW_WIDTH = 7680;
const MAX_WINDOW_HEIGHT = 4320;
const MIN_VISIBLE_SIZE = 80;

function finiteNumber(value) {
  return Number.isFinite(value) ? Math.round(value) : undefined;
}

function normalizedDimension(value, minimum, fallback, maximum) {
  const number = finiteNumber(value);
  if (number === undefined || number <= 0 || number > maximum) {
    return fallback;
  }
  return Math.max(minimum, number);
}

function primaryWorkArea(displays) {
  const display = displays.find((item) => item?.primary) || displays[0];
  return display?.workArea || {
    x: 0,
    y: 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  };
}

function centeredBounds(width, height, workArea) {
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}

function visibleIntersection(bounds, workArea) {
  const width = Math.max(
    0,
    Math.min(bounds.x + bounds.width, workArea.x + workArea.width)
      - Math.max(bounds.x, workArea.x),
  );
  const height = Math.max(
    0,
    Math.min(bounds.y + bounds.height, workArea.y + workArea.height)
      - Math.max(bounds.y, workArea.y),
  );
  return width >= MIN_VISIBLE_SIZE && height >= MIN_VISIBLE_SIZE;
}

export function normalizeWindowState(raw, displays = []) {
  const workArea = primaryWorkArea(displays);
  const width = normalizedDimension(
    raw?.bounds?.width,
    MIN_WINDOW_WIDTH,
    Math.min(DEFAULT_WINDOW_WIDTH, workArea.width),
    MAX_WINDOW_WIDTH,
  );
  const height = normalizedDimension(
    raw?.bounds?.height,
    MIN_WINDOW_HEIGHT,
    Math.min(DEFAULT_WINDOW_HEIGHT, workArea.height),
    MAX_WINDOW_HEIGHT,
  );
  const x = finiteNumber(raw?.bounds?.x);
  const y = finiteNumber(raw?.bounds?.y);
  const candidate = x === undefined || y === undefined
    ? centeredBounds(width, height, workArea)
    : { x, y, width, height };
  const visible = displays.length === 0
    || displays.some((display) => visibleIntersection(candidate, display.workArea));

  return {
    bounds: visible ? candidate : centeredBounds(width, height, workArea),
    maximized: typeof raw?.maximized === "boolean" ? raw.maximized : false,
  };
}

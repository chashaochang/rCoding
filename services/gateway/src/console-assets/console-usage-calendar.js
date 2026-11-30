import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const WEEK_COUNT = 53;
const DAYS_PER_WEEK = 7;
const VISIBLE_DAY_COUNT = 365;

export function buildUsageCalendar(activity, options = {}) {
  const now = validDate(options.now) ?? new Date();
  const today = startOfLocalDay(now);
  const rangeStart = addLocalDays(today, -(VISIBLE_DAY_COUNT - 1));
  const currentWeekStart = startOfLocalWeek(today);
  const gridStart = addLocalDays(currentWeekStart, -(WEEK_COUNT - 1) * DAYS_PER_WEEK);
  const activityByDate = new Map(
    (Array.isArray(activity) ? activity : []).flatMap((item) => {
      const date = normalizeDateKey(item?.date);
      return date ? [[date, item]] : [];
    }),
  );
  const positiveValues = [...activityByDate.values()]
    .map((item) => tokenCount(item?.rawTokens ?? item?.effectiveTokens))
    .filter((value) => value > 0)
    .sort((left, right) => left - right);
  const thresholds = intensityThresholds(positiveValues);
  const weeks = [];

  for (let weekIndex = 0; weekIndex < WEEK_COUNT; weekIndex += 1) {
    const week = [];
    for (let weekday = 0; weekday < DAYS_PER_WEEK; weekday += 1) {
      const date = addLocalDays(
        gridStart,
        weekIndex * DAYS_PER_WEEK + weekday,
      );
      const dateKey = localDateKey(date);
      const inRange = date >= rangeStart && date <= today;
      const point = inRange ? activityByDate.get(dateKey) : undefined;
      const rawTokens = tokenCount(point?.rawTokens ?? point?.effectiveTokens);
      const effectiveTokens = tokenCount(point?.effectiveTokens ?? point?.rawTokens);
      week.push({
        date: dateKey,
        weekday,
        inRange,
        rawTokens: inRange ? rawTokens : 0,
        effectiveTokens: inRange ? effectiveTokens : 0,
        sessionCount: inRange ? tokenCount(point?.sessionCount) : 0,
        level: inRange ? intensityLevel(rawTokens, thresholds) : 0,
      });
    }
    weeks.push(week);
  }

  return {
    weeks,
    monthLabels: buildMonthLabels(weeks),
    weekdayLabels: [
      { row: 0, label: t("一") },
      { row: 2, label: t("三") },
      { row: 4, label: t("五") },
    ],
    rangeStart: localDateKey(rangeStart),
    rangeEnd: localDateKey(today),
  };
}

export function renderUsageCalendar(target, activity, options = {}) {
  if (!target?.replaceChildren) return;
  const documentRef = target.ownerDocument || globalThis.document;
  if (!documentRef) return;
  const calendar = buildUsageCalendar(activity, options);
  const formatNumber = options.formatNumber
    ?? ((value) => new Intl.NumberFormat().format(value));
  const formatDate = options.formatDate
    ?? ((value) => new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(localDateFromKey(value)));
  target.replaceChildren();

  const viewport = documentRef.createElement("div");
  viewport.className = "usage-calendar-viewport";
  const canvas = documentRef.createElement("div");
  canvas.className = "usage-calendar-canvas";
  const monthLabels = documentRef.createElement("div");
  monthLabels.className = "usage-calendar-months";
  monthLabels.setAttribute("aria-hidden", "true");
  for (const item of calendar.monthLabels) {
    const label = documentRef.createElement("span");
    label.style.gridColumn = `${item.weekIndex + 1}`;
    label.textContent = item.label;
    monthLabels.append(label);
  }

  const body = documentRef.createElement("div");
  body.className = "usage-calendar-body";
  const weekdays = documentRef.createElement("div");
  weekdays.className = "usage-calendar-weekdays";
  weekdays.setAttribute("aria-hidden", "true");
  for (const item of calendar.weekdayLabels) {
    const label = documentRef.createElement("span");
    label.style.gridRow = `${item.row + 1}`;
    label.textContent = item.label;
    weekdays.append(label);
  }

  const cells = documentRef.createElement("div");
  cells.className = "usage-calendar-cells";
  cells.setAttribute("aria-label", t("年度 Token 活跃日历"));
  const tooltip = documentRef.createElement("div");
  tooltip.className = "usage-calendar-tooltip";
  tooltip.setAttribute("role", "status");
  tooltip.setAttribute("aria-hidden", "true");

  const hideTooltip = () => {
    tooltip.classList.remove("is-visible");
    tooltip.setAttribute("aria-hidden", "true");
  };
  const focusableButtons = [];
  let rovingButton = null;
  const setRovingButton = (button) => {
    if (rovingButton && rovingButton !== button) {
      rovingButton.tabIndex = -1;
    }
    button.tabIndex = 0;
    rovingButton = button;
  };
  for (const week of calendar.weeks) {
    for (const cell of week) {
      if (!cell.inRange) {
        const padding = documentRef.createElement("span");
        padding.className = "usage-calendar-cell is-padding";
        padding.setAttribute("aria-hidden", "true");
        cells.append(padding);
        continue;
      }
      const button = documentRef.createElement("button");
      button.type = "button";
      button.className = `usage-calendar-cell level-${cell.level}`;
      button.tabIndex = -1;
      if (cell.date === calendar.rangeEnd) {
        button.setAttribute("aria-current", "date");
        setRovingButton(button);
      }
      const description = tf("{date}，{tokens} Token，{sessions} 个会话", {
        date: formatDate(cell.date),
        tokens: formatNumber(cell.rawTokens),
        sessions: formatNumber(cell.sessionCount),
      });
      button.setAttribute("aria-label", description);
      button.title = description;
      const showTooltip = () => {
        tooltip.textContent = description;
        tooltip.classList.add("is-visible");
        tooltip.setAttribute("aria-hidden", "false");
      };
      button.addEventListener("mouseenter", showTooltip);
      button.addEventListener("focus", () => {
        setRovingButton(button);
        showTooltip();
      });
      const focusIndex = focusableButtons.length;
      button.addEventListener("keydown", (event) => {
        const nextIndex = nextUsageCalendarFocusIndex(
          focusIndex,
          event.key,
          focusableButtons.length,
          cell.weekday,
        );
        if (nextIndex === focusIndex && !CALENDAR_NAVIGATION_KEYS.has(event.key)) {
          return;
        }
        event.preventDefault();
        const nextButton = focusableButtons[nextIndex];
        if (!nextButton) return;
        setRovingButton(nextButton);
        nextButton.focus();
      });
      focusableButtons.push(button);
      cells.append(button);
    }
  }
  // 跨日期格移动时保持详情可见，只在离开整个日历或键盘焦点移出后隐藏。
  cells.addEventListener("mouseleave", hideTooltip);
  cells.addEventListener("focusout", (event) => {
    if (!cells.contains(event.relatedTarget)) {
      hideTooltip();
    }
  });

  body.append(weekdays, cells);
  canvas.append(monthLabels, body);
  viewport.append(canvas);
  target.append(viewport, tooltip);
  // 年度日历从最早日期向右排列，首次展示直接定位到最近一周。
  viewport.scrollLeft = Number.MAX_SAFE_INTEGER;
}

const CALENDAR_NAVIGATION_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);

export function nextUsageCalendarFocusIndex(
  currentIndex,
  key,
  total,
  weekday,
) {
  const itemCount = Math.max(0, Math.trunc(Number(total) || 0));
  if (itemCount === 0) return -1;
  const current = Math.min(
    itemCount - 1,
    Math.max(0, Math.trunc(Number(currentIndex) || 0)),
  );
  const day = Math.min(6, Math.max(0, Math.trunc(Number(weekday) || 0)));
  const offsets = {
    ArrowUp: -1,
    ArrowDown: 1,
    ArrowLeft: -DAYS_PER_WEEK,
    ArrowRight: DAYS_PER_WEEK,
    Home: -day,
    End: DAYS_PER_WEEK - day - 1,
  };
  if (!(key in offsets)) return current;
  return Math.min(itemCount - 1, Math.max(0, current + offsets[key]));
}

function buildMonthLabels(weeks) {
  const labels = [];
  let previousMonth = "";
  for (let weekIndex = 0; weekIndex < weeks.length; weekIndex += 1) {
    const cell = weeks[weekIndex].find((item) => item.inRange);
    if (!cell) continue;
    const month = cell.date.slice(0, 7);
    if (month === previousMonth) continue;
    previousMonth = month;
    const date = localDateFromKey(cell.date);
    labels.push({
      weekIndex,
      label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(date),
    });
  }
  return labels;
}

function intensityThresholds(values) {
  if (values.length === 0) return [];
  if (values.length === 1) return [0, 0, 0, values[0]];
  return [0.25, 0.5, 0.75].map((quantile) => (
    values[Math.floor((values.length - 1) * quantile)]
  ));
}

function intensityLevel(value, thresholds) {
  if (value <= 0 || thresholds.length === 0) return 0;
  if (thresholds.length === 4) return 4;
  if (value <= thresholds[0]) return 1;
  if (value <= thresholds[1]) return 2;
  if (value <= thresholds[2]) return 3;
  return 4;
}

function normalizeDateKey(value) {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function validDate(value) {
  const date = value instanceof Date ? new Date(value) : new Date(value || "");
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfLocalDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function startOfLocalWeek(value) {
  const date = startOfLocalDay(value);
  const mondayOffset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - mondayOffset);
  return date;
}

function addLocalDays(value, days) {
  const date = new Date(value);
  date.setDate(date.getDate() + days);
  return date;
}

function localDateKey(date) {
  return [
    date.getFullYear(),
    `${date.getMonth() + 1}`.padStart(2, "0"),
    `${date.getDate()}`.padStart(2, "0"),
  ].join("-");
}

function localDateFromKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function tokenCount(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(number)))
    : 0;
}

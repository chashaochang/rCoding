const DEFAULT_PAGE_BYTES = 256 * 1024;
const DEFAULT_VIEW_MAX_BYTES = 2 * 1024 * 1024;

export function normalizeAgentContentReference(value) {
  const contentRef = typeof value?.contentRef === "string"
    ? value.contentRef.trim()
    : "";
  if (!contentRef) {
    return null;
  }
  const retainedBytes = nonNegativeInteger(value.retainedBytes);
  const totalBytes = Math.max(retainedBytes, nonNegativeInteger(value.totalBytes));
  return {
    contentRef,
    totalBytes,
    retainedBytes,
    omittedBytes: Math.max(
      nonNegativeInteger(value.omittedBytes),
      totalBytes - retainedBytes,
    ),
  };
}

export function ensureAgentContentDisplay(displays, reference) {
  const normalized = normalizeAgentContentReference(reference);
  if (!normalized || !(displays instanceof Map)) {
    return null;
  }
  let display = displays.get(normalized.contentRef);
  if (!display) {
    display = {
      ...normalized,
      pages: [],
      mode: "preview",
      loading: false,
      error: "",
      requestId: 0,
      omittedRange: null,
    };
    displays.set(normalized.contentRef, display);
    return display;
  }
  Object.assign(display, normalized);
  display.pages = normalizePages(display.pages)
    .filter((page) => page.startByte < normalized.retainedBytes)
    .map((page) => ({
      ...page,
      endByte: Math.min(page.endByte, normalized.retainedBytes),
    }))
    .filter((page) => page.endByte > page.startByte);
  return display;
}

export function beginAgentContentPageRequest(display, options = {}) {
  if (!display || display.loading || display.retainedBytes <= 0) {
    return null;
  }
  const pageBytes = positiveInteger(options.pageBytes, DEFAULT_PAGE_BYTES);
  const maxViewBytes = positiveInteger(options.maxViewBytes, DEFAULT_VIEW_MAX_BYTES);
  const mode = options.mode === "tail" || options.mode === "head"
    ? options.mode
    : "more";
  const replace = mode !== "more";
  const loadedBytes = replace ? 0 : agentContentLoadedBytes(display);
  const remainingBudget = Math.max(0, maxViewBytes - loadedBytes);
  if (remainingBudget <= 0) {
    return null;
  }
  const currentEnd = display.pages.reduce(
    (maximum, page) => Math.max(maximum, nonNegativeInteger(page?.endByte)),
    0,
  );
  const offset = mode === "tail"
    ? Math.max(0, display.retainedBytes - Math.min(pageBytes, maxViewBytes))
    : mode === "head"
      ? 0
      : currentEnd;
  if (offset >= display.retainedBytes) {
    return null;
  }
  const limit = Math.min(
    pageBytes,
    remainingBudget,
    display.retainedBytes - offset,
  );
  if (limit <= 0) {
    return null;
  }
  display.requestId += 1;
  display.loading = true;
  display.error = "";
  return {
    id: display.requestId,
    contentRef: display.contentRef,
    offset,
    limit,
    replace,
    mode: mode === "tail" ? "tail" : "head",
    maxViewBytes,
  };
}

export function completeAgentContentPageRequest(display, request, payload) {
  if (!isCurrentRequest(display, request)) {
    return false;
  }
  const page = normalizeContentPage(payload?.content || payload);
  if (!page || page.contentRef !== display.contentRef) {
    display.loading = false;
    display.error = "agent_content_page_invalid";
    return false;
  }
  const pages = request.replace ? [] : normalizePages(display.pages);
  const withoutSameStart = pages.filter((current) => current.startByte !== page.startByte);
  display.pages = limitPagesByBytes(
    [...withoutSameStart, page].sort((left, right) => left.startByte - right.startByte),
    request.maxViewBytes,
  );
  display.mode = request.mode;
  display.totalBytes = page.totalBytes;
  display.retainedBytes = page.retainedBytes;
  display.omittedBytes = page.omittedBytes;
  display.omittedRange = page.omittedRange;
  display.loading = false;
  display.error = "";
  return true;
}

export function failAgentContentPageRequest(display, request, error) {
  if (!isCurrentRequest(display, request)) {
    return false;
  }
  display.loading = false;
  display.error = error instanceof Error ? error.message : String(error || "");
  return true;
}

export function agentContentLoadedBytes(display) {
  const pages = normalizePages(display?.pages);
  if (pages.length === 0) {
    return 0;
  }
  let total = 0;
  let start = pages[0].startByte;
  let end = pages[0].endByte;
  for (const page of pages.slice(1)) {
    if (page.startByte <= end) {
      end = Math.max(end, page.endByte);
      continue;
    }
    total += end - start;
    start = page.startByte;
    end = page.endByte;
  }
  return total + end - start;
}

export function agentContentCanLoadMore(display, maxViewBytes = DEFAULT_VIEW_MAX_BYTES) {
  if (!display || display.loading || display.retainedBytes <= 0) {
    return false;
  }
  const endByte = display.pages.reduce(
    (maximum, page) => Math.max(maximum, nonNegativeInteger(page?.endByte)),
    0,
  );
  return endByte < display.retainedBytes
    && agentContentLoadedBytes(display) < positiveInteger(maxViewBytes, DEFAULT_VIEW_MAX_BYTES);
}

export function agentContentCanLoadTail(display, pageBytes = DEFAULT_PAGE_BYTES) {
  if (!display || display.loading || display.retainedBytes <= 0) {
    return false;
  }
  const tailStart = Math.max(0, display.retainedBytes - positiveInteger(pageBytes, DEFAULT_PAGE_BYTES));
  return display.mode !== "tail"
    || display.pages.length !== 1
    || display.pages[0].startByte !== tailStart;
}

export function agentContentDisplayText(display, labels = {}) {
  const pages = normalizePages(display?.pages);
  if (pages.length === 0) {
    return "";
  }
  const unloadedMarker = labels.unloaded || "\n…\n";
  const omittedMarker = labels.omitted || "\n…\n";
  const omittedBoundary = nonNegativeInteger(display?.omittedRange?.startByte);
  const hasOmittedRange = display?.omittedRange
    && nonNegativeInteger(display.omittedRange.endByte) > omittedBoundary;
  const parts = [];
  let previousEnd = 0;
  let omissionInserted = false;

  for (const page of pages) {
    if (page.startByte > previousEnd) {
      parts.push(unloadedMarker);
    }
    if (hasOmittedRange && !omissionInserted && omittedBoundary <= page.startByte) {
      parts.push(omittedMarker);
      omissionInserted = true;
    }
    if (
      hasOmittedRange
      && !omissionInserted
      && omittedBoundary > page.startByte
      && omittedBoundary < page.endByte
    ) {
      const splitAt = omittedBoundary - page.startByte;
      const [head, tail] = splitTextAtUtf8Byte(page.text, splitAt);
      parts.push(head, omittedMarker, tail);
      omissionInserted = true;
    } else {
      parts.push(page.text);
    }
    previousEnd = Math.max(previousEnd, page.endByte);
  }
  return parts.join("");
}

function normalizeContentPage(value) {
  const contentRef = typeof value?.contentRef === "string" ? value.contentRef.trim() : "";
  const text = typeof value?.text === "string" ? value.text : null;
  const startByte = nonNegativeInteger(value?.startByte);
  const endByte = nonNegativeInteger(value?.endByte);
  if (!contentRef || text === null || endByte < startByte) {
    return null;
  }
  const retainedBytes = Math.max(endByte, nonNegativeInteger(value.retainedBytes));
  const totalBytes = Math.max(retainedBytes, nonNegativeInteger(value.totalBytes));
  const omittedStart = nonNegativeInteger(value?.omittedRange?.startByte);
  const omittedEnd = nonNegativeInteger(value?.omittedRange?.endByte);
  return {
    contentRef,
    text,
    startByte,
    endByte,
    totalBytes,
    retainedBytes,
    omittedBytes: Math.max(
      nonNegativeInteger(value.omittedBytes),
      totalBytes - retainedBytes,
    ),
    omittedRange: omittedEnd > omittedStart
      ? { startByte: omittedStart, endByte: omittedEnd }
      : null,
  };
}

function normalizePages(pages) {
  return (Array.isArray(pages) ? pages : [])
    .filter((page) => (
      page
      && typeof page.text === "string"
      && Number.isFinite(Number(page.startByte))
      && Number.isFinite(Number(page.endByte))
      && Number(page.endByte) >= Number(page.startByte)
    ))
    .map((page) => ({
      ...page,
      startByte: nonNegativeInteger(page.startByte),
      endByte: nonNegativeInteger(page.endByte),
    }))
    .sort((left, right) => left.startByte - right.startByte);
}

function limitPagesByBytes(pages, maxBytes) {
  const result = [];
  let retained = 0;
  for (const page of pages) {
    const size = Math.max(0, page.endByte - page.startByte);
    if (retained + size > maxBytes) {
      break;
    }
    result.push(page);
    retained += size;
  }
  return result;
}

function splitTextAtUtf8Byte(value, offset) {
  const encoded = new TextEncoder().encode(value);
  const safeOffset = Math.max(0, Math.min(encoded.length, nonNegativeInteger(offset)));
  const decoder = new TextDecoder();
  return [
    decoder.decode(encoded.slice(0, safeOffset)),
    decoder.decode(encoded.slice(safeOffset)),
  ];
}

function isCurrentRequest(display, request) {
  return Boolean(
    display
    && request
    && display.loading
    && display.requestId === request.id
    && display.contentRef === request.contentRef,
  );
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback;
}

function nonNegativeInteger(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

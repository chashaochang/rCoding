function boundedScrollTop(value) {
  return Math.max(0, Number(value) || 0);
}

function directMessageRows(list) {
  return Array.from(list?.children || []);
}

export function captureVisibleMessageAnchor(stream, list) {
  const scrollTop = boundedScrollTop(stream?.scrollTop);
  const viewport = stream?.getBoundingClientRect?.();
  const viewportTop = Number(viewport?.top);
  const viewportBottom = Number(viewport?.bottom);
  let firstIntersecting = null;
  let anchor = null;

  if (Number.isFinite(viewportTop) && Number.isFinite(viewportBottom)) {
    for (const row of directMessageRows(list)) {
      const messageId = String(row?.dataset?.messageId || "");
      const rect = row?.getBoundingClientRect?.();
      const top = Number(rect?.top);
      const bottom = Number(rect?.bottom);
      if (
        !messageId
        || !Number.isFinite(top)
        || !Number.isFinite(bottom)
        || bottom <= viewportTop
        || top >= viewportBottom
      ) {
        continue;
      }
      const candidate = { messageId, top };
      firstIntersecting ||= candidate;
      if (top >= viewportTop) {
        anchor = candidate;
        break;
      }
    }
  }

  anchor ||= firstIntersecting;
  return {
    preserveVisibleMessageAnchor: true,
    scrollTop,
    messageId: anchor?.messageId || "",
    offsetTop: anchor ? anchor.top - viewportTop : 0,
  };
}

export function restoreVisibleMessageAnchor(stream, list, snapshot) {
  const fallbackScrollTop = boundedScrollTop(snapshot?.scrollTop);
  if (!stream) {
    return fallbackScrollTop;
  }

  let nextScrollTop = fallbackScrollTop;
  const messageId = String(snapshot?.messageId || "");
  const viewport = stream.getBoundingClientRect?.();
  const viewportTop = Number(viewport?.top);
  const expectedOffsetTop = Number(snapshot?.offsetTop);
  const anchor = messageId
    ? directMessageRows(list).find((row) => row?.dataset?.messageId === messageId)
    : null;
  const anchorTop = Number(anchor?.getBoundingClientRect?.()?.top);

  if (
    anchor
    && Number.isFinite(viewportTop)
    && Number.isFinite(expectedOffsetTop)
    && Number.isFinite(anchorTop)
  ) {
    // 按当前偏移差增量修正，浏览器已经执行原生滚动锚定时差值自然为零。
    const currentScrollTop = boundedScrollTop(stream.scrollTop);
    nextScrollTop = boundedScrollTop(
      currentScrollTop + (anchorTop - viewportTop - expectedOffsetTop),
    );
  }

  stream.scrollTop = nextScrollTop;
  return nextScrollTop;
}

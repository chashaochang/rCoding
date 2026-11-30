function parseMarkdownListItem(line) {
  const trimmed = String(line ?? "").trim();
  const ordered = trimmed.match(/^(\d+)\.\s+(.*)$/);
  if (ordered) {
    const parsedStart = Number.parseInt(ordered[1], 10);
    return {
      ordered: true,
      start: Number.isSafeInteger(parsedStart) ? parsedStart : 1,
      text: ordered[2],
    };
  }

  const unordered = trimmed.match(/^[-*]\s+(.*)$/);
  if (unordered) {
    return {
      ordered: false,
      start: null,
      text: unordered[1],
    };
  }

  return null;
}

export function scanMarkdownListBlock(lines, startIndex) {
  const first = parseMarkdownListItem(lines[startIndex]);
  if (!first) {
    return null;
  }

  const items = [];
  let index = startIndex;

  while (index < lines.length) {
    const item = parseMarkdownListItem(lines[index]);
    if (item?.ordered === first.ordered) {
      items.push(item.text);
      index += 1;
      continue;
    }

    if (String(lines[index] ?? "").trim() === "") {
      let nextItemIndex = index + 1;
      while (
        nextItemIndex < lines.length
        && String(lines[nextItemIndex] ?? "").trim() === ""
      ) {
        nextItemIndex += 1;
      }

      // Markdown 允许平级列表项之间留空行，但不能跨过其他块级内容继续合并。
      const nextItem = parseMarkdownListItem(lines[nextItemIndex]);
      if (nextItem?.ordered === first.ordered) {
        index = nextItemIndex;
        continue;
      }
    }

    break;
  }

  return {
    ordered: first.ordered,
    start: first.start,
    items,
    nextIndex: index,
  };
}

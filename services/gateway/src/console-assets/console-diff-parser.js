function hunkCoordinates(line) {
  const match = String(line || "").match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
  return match ? { oldLine: Number(match[1]), newLine: Number(match[2]) } : null;
}

export function splitUnifiedDiffContent(content, initialCoordinates = {}) {
  const rows = [];
  let oldLine = Number.isFinite(initialCoordinates.oldLine) ? Number(initialCoordinates.oldLine) : null;
  let newLine = Number.isFinite(initialCoordinates.newLine) ? Number(initialCoordinates.newLine) : null;
  let removed = [];
  let added = [];

  function flushChanges() {
    const length = Math.max(removed.length, added.length);
    for (let index = 0; index < length; index += 1) {
      const left = removed[index];
      const right = added[index];
      rows.push({
        left: left?.text || "",
        right: right?.text || "",
        leftNumber: left?.number ?? null,
        rightNumber: right?.number ?? null,
        leftClass: left ? "removed" : "filler",
        rightClass: right ? "added" : "filler",
        change: true,
      });
    }
    removed = [];
    added = [];
  }

  for (const line of String(content || "").split("\n")) {
    const coordinates = hunkCoordinates(line);
    if (coordinates) {
      flushChanges();
      oldLine = coordinates.oldLine;
      newLine = coordinates.newLine;
      rows.push({
        left: line,
        right: line,
        leftNumber: null,
        rightNumber: null,
        leftClass: "hunk",
        rightClass: "hunk",
        change: false,
      });
      continue;
    }
    if (oldLine === null || newLine === null) {
      flushChanges();
      rows.push({
        left: line,
        right: line,
        leftNumber: null,
        rightNumber: null,
        leftClass: "meta",
        rightClass: "meta",
        change: false,
      });
      continue;
    }
    if (line.startsWith("-") && !line.startsWith("---")) {
      removed.push({ text: line.slice(1), number: oldLine });
      oldLine += 1;
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      added.push({ text: line.slice(1), number: newLine });
      newLine += 1;
      continue;
    }
    flushChanges();
    if (line.startsWith(" ")) {
      rows.push({
        left: line.slice(1),
        right: line.slice(1),
        leftNumber: oldLine,
        rightNumber: newLine,
        leftClass: "context",
        rightClass: "context",
        change: false,
      });
      oldLine += 1;
      newLine += 1;
      continue;
    }
    rows.push({
      left: line,
      right: line,
      leftNumber: null,
      rightNumber: null,
      leftClass: "meta",
      rightClass: "meta",
      change: false,
    });
  }
  flushChanges();

  return {
    leftText: rows.map((row) => row.left).join("\n"),
    rightText: rows.map((row) => row.right).join("\n"),
    leftLineNumbers: rows.map((row) => row.leftNumber),
    rightLineNumbers: rows.map((row) => row.rightNumber),
    leftLineClasses: rows.map((row) => row.leftClass),
    rightLineClasses: rows.map((row) => row.rightClass),
    changeLines: rows.flatMap((row, index) => row.change ? [index + 1] : []),
  };
}

export function unifiedDiffChangeLines(content) {
  return String(content || "")
    .split("\n")
    .flatMap((line, index) => (
      (line.startsWith("+") && !line.startsWith("+++"))
      || (line.startsWith("-") && !line.startsWith("---"))
        ? [index + 1]
        : []
    ));
}

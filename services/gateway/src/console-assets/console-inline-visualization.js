export const MAX_INLINE_VISUALIZATIONS_PER_MESSAGE = 4;
export const MAX_ACTIVE_INLINE_VISUALIZATIONS = 2;

function normalizeVisualizationPath(value) {
  const normalized = String(value || "").trim().replaceAll("\\", "/");
  if (
    !normalized
    || normalized.length > 512
    || normalized.startsWith("/")
    || /^[a-zA-Z]:\//.test(normalized)
    || normalized.includes("\0")
    || normalized.split("/").includes("..")
    || !normalized.toLowerCase().endsWith(".html")
  ) {
    return "";
  }
  return normalized.split("/").filter((part) => part && part !== ".").join("/");
}

export function normalizeAssistantContentBlocks(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const blocks = [];
  let visualizationCount = 0;
  for (const block of value) {
    if (block?.type === "markdown" && typeof block.text === "string" && block.text) {
      blocks.push({ type: "markdown", text: block.text });
      continue;
    }
    if (
      block?.type !== "inline-visualization"
      || visualizationCount >= MAX_INLINE_VISUALIZATIONS_PER_MESSAGE
    ) {
      continue;
    }
    const file = normalizeVisualizationPath(block.file);
    if (!file) {
      continue;
    }
    blocks.push({
      type: "inline-visualization",
      file,
      displayName: String(
        block.displayName || file.split("/").at(-1) || "visualization.html",
      ).slice(0, 160),
    });
    visualizationCount += 1;
  }

  return visualizationCount > 0 ? blocks : [];
}

export function assistantContentBlocksSignature(value) {
  return JSON.stringify(normalizeAssistantContentBlocks(value));
}

const FALLBACK_COLORS = {
  plugin: "#5B6472",
  skill: "#7C3AED",
  app: "#2563EB",
  mcp: "#0B7285",
  hook: "#A14B18",
};

export function normalizeExtensionBrandColor(value) {
  const color = typeof value === "string" ? value.trim() : "";
  const shortMatch = /^#([0-9a-f]{3})$/i.exec(color);
  if (shortMatch) {
    return `#${[...shortMatch[1]].map((item) => item.repeat(2)).join("")}`.toUpperCase();
  }
  if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(color)) {
    return color.toUpperCase();
  }
  return undefined;
}

function safeLogoUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function fallbackText(item) {
  const label = [item?.displayName, item?.title, item?.name]
    .find((value) => typeof value === "string" && value.trim());
  return label ? [...label.trim()][0].toLocaleUpperCase() : "?";
}

function foregroundColor(brandColor) {
  const hex = brandColor.slice(1, 7);
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  const luminance = (red * 299 + green * 587 + blue * 114) / 1000;
  return luminance >= 150 ? "#111111" : "#FFFFFF";
}

export function extensionVisualModel(item = {}, kind = "plugin") {
  const normalizedKind = Object.hasOwn(FALLBACK_COLORS, kind) ? kind : "plugin";
  const brandColor = normalizeExtensionBrandColor(item.brandColor)
    ?? FALLBACK_COLORS[normalizedKind];
  return {
    brandColor,
    foregroundColor: foregroundColor(brandColor),
    fallbackText: fallbackText(item),
    kind: normalizedKind,
    logoUrl: safeLogoUrl(item.logoUrl),
    logoUrlDark: safeLogoUrl(item.logoUrlDark),
  };
}

export function extensionTabCount(state, tab) {
  if (!state?.extensionLoaded?.[tab]) {
    return null;
  }
  const itemsByTab = {
    plugins: state.extensionPlugins,
    skills: state.extensionSkills,
    apps: state.extensionApps,
    mcp: state.extensionMcpServers,
    hooks: state.extensionHooks,
  };
  const items = itemsByTab[tab];
  return Array.isArray(items) ? items.length : 0;
}

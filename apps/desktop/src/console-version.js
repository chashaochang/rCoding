export const MAX_CONSOLE_VERSION_LENGTH = 80;

const CONSOLE_VERSION_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/;

export function normalizeConsoleVersion(value) {
  const normalized = String(value || "").trim();
  if (
    !normalized
    || normalized.length > MAX_CONSOLE_VERSION_LENGTH
    || !CONSOLE_VERSION_PATTERN.test(normalized)
  ) {
    return "";
  }
  return normalized;
}

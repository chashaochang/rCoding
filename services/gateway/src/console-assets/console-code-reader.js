const MODULE_URL = new URL(
  "./vendor/code-reader-6.0.0.mjs?v=console-session-toolbar-20260923-schedule-recovery-20261020",
  import.meta.url,
).toString();
let modulePromise;

export function loadCodeReaderModule(importModule = (url) => import(url)) {
  modulePromise ||= importModule(MODULE_URL);
  return modulePromise;
}

export function codeReaderModuleUrl() {
  return MODULE_URL;
}

export function resetCodeReaderModuleForTest() {
  modulePromise = undefined;
}

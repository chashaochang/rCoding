import { tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export function consoleFeatureModuleUrl(baseUrl, requestVersion = 0) {
  const normalizedVersion = Math.max(0, Math.floor(Number(requestVersion) || 0));
  if (!normalizedVersion) return baseUrl;
  return `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}rcodingRetry=${normalizedVersion}`;
}

export function createConsoleFeatureLoader({
  exportName,
  loadModule,
  createController,
}) {
  let controller = null;
  let pending = null;
  let generation = 0;
  let requestVersion = 0;

  async function load() {
    if (controller) return controller;
    if (pending) return pending;

    const requestGeneration = generation;
    const currentRequestVersion = requestVersion;
    const request = (async () => {
      const module = await loadModule(currentRequestVersion);
      // 登出或上下文重置后，旧请求不能继续创建会绑定 DOM 事件的控制器。
      if (requestGeneration !== generation) return null;
      const factory = module?.[exportName];
      if (typeof factory !== "function") {
        throw new Error(tf("功能模块缺少 {name} 导出", { name: exportName }));
      }
      const created = createController(factory);
      controller = created;
      return controller;
    })();

    pending = request;
    try {
      return await request;
    } catch (error) {
      if (requestVersion === currentRequestVersion) requestVersion += 1;
      throw error;
    } finally {
      if (pending === request) pending = null;
    }
  }

  return {
    load,
    peek: () => controller,
    reset() {
      generation += 1;
      requestVersion += 1;
      pending = null;
      controller?.reset?.();
    },
  };
}

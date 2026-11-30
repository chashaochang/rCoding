/**
 * 匿名使用统计开关：读取一次状态，切换时提交；环境变量关闭时开关保持禁用。
 */
export function createUsageReportToggle({ state, toggle, requestJson }) {
  let status = null;
  let busy = false;

  function render() {
    if (!toggle) return;
    toggle.checked = Boolean(status?.enabled);
    toggle.setAttribute("aria-checked", toggle.checked ? "true" : "false");
    toggle.disabled = busy || !status || Boolean(status.lockedByEnv);
  }

  async function load() {
    if (!toggle || !state.token || busy) return;
    try {
      status = await requestJson("/console-api/usage-report");
    } catch {
      status = null;
    }
    render();
  }

  async function change() {
    if (!toggle || !status || busy) return;
    const enabled = toggle.checked;
    busy = true;
    render();
    try {
      status = await requestJson("/console-api/usage-report", {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
    } catch {
      // 保存失败时回到服务端状态。
    } finally {
      busy = false;
      render();
    }
  }

  toggle?.addEventListener("change", () => {
    void change();
  });

  return { load, render };
}

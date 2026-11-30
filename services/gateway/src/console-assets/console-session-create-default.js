// 只重置新建表单草稿；不修改已建立的会话、Provider 选择或工作区。
export function resetSessionCreationRuntime(elements) {
  for (const name of ["sessionCreateModel", "sessionCreateReasoning", "sessionCreateSpeed"]) {
    if (elements[name]) elements[name].value = "";
  }
}

export function reconcileSessionCreationProvider(elements, providerId) {
  const select = elements.sessionCreateModel;
  if (!select || select.dataset.creationProvider === providerId) return false;
  // 同名模型也必须按配置ID隔离；同Provider实时目录刷新不覆盖本次手选。
  resetSessionCreationRuntime(elements);
  select.dataset.creationProvider = providerId;
  return true;
}

export function sessionCreationModelChoices(source, currentValue = "") {
  const models = (Array.isArray(source) ? source : []).slice(0, 256);
  const selected = String(currentValue || "").trim();
  // 同 Provider 刷新可能暂缺所选型号，保留本次选择供用户重试，不悄悄降为默认。
  // 这最多补一项临时 UI 选项，不增加 Provider 名单或网络请求。
  if (selected && !models.some((model) => model.id === selected)) {
    models.push({ id: selected, label: selected });
  }
  return { models, currentValue: selected };
}

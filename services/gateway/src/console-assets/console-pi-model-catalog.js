const fields = ["name", "reasoning", "input", "contextWindow", "maxTokens", "cost.input", "cost.output", "cost.cacheRead", "cost.cacheWrite"];
const get = (model, path) => path.split(".").reduce((value, key) => value?.[key], model);
function set(model, path, value) {
  const [key, nested] = path.split(".");
  if (nested) {
    model[key] = { ...model[key] };
    if (value === undefined) delete model[key][nested]; else model[key][nested] = structuredClone(value);
    if (!Object.keys(model[key]).length) delete model[key];
  } else if (value === undefined) delete model[key]; else model[key] = structuredClone(value);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 只填写明确的空字段。false、0 和手工输入的无效值都不能被异步响应覆盖。
export function fillPiModelMetadata(current, preset) {
  const draft = structuredClone(current), changes = [];
  for (const path of fields) {
    const before = get(draft, path), after = get(preset, path);
    if (after === undefined || before !== undefined && before !== "") continue;
    set(draft, path, after); changes.push({ path, before, after: structuredClone(after) });
  }
  let limitConflict = false;
  if (Number(draft.maxTokens) > Number(draft.contextWindow)) {
    const conflict = changes.find(change => change.path === "maxTokens") ?? changes.find(change => change.path === "contextWindow");
    if (conflict) { set(draft, conflict.path, conflict.before); changes.splice(changes.indexOf(conflict), 1); limitConflict = true; }
  }
  return { draft, changes, limitConflict };
}

export function undoPiModelMetadata(current, changes) {
  const draft = structuredClone(current);
  // 只撤回尚未再次修改的自动值，保留查询后和撤销前的手动编辑。
  for (const change of changes) if (same(get(draft, change.path), change.after)) set(draft, change.path, change.before);
  return draft;
}

export function createPiModelCatalogControl({ el, t, modelId, readDraft, applyDraft, getConnection, lookup, isCurrent }) {
  const element = el("section", "provider-pi-catalog");
  const actions = el("div", "provider-pi-model-actions");
  const fill = el("button", "ghost-button", t("自动填充"));
  fill.type = "button"; fill.dataset.role = "piModelAutofill";
  const undo = el("button", "ghost-button", t("撤销填充"));
  undo.type = "button"; undo.hidden = true; undo.dataset.role = "piModelAutofillUndo";
  const status = el("p", "subtle provider-pi-catalog-status", t("只填写空字段，保存后生效。"));
  status.setAttribute("aria-live", "polite"); status.dataset.role = "piModelCatalogStatus";
  actions.append(fill, undo); element.append(actions, status);
  let busy = false, changes = [];
  undo.addEventListener("click", () => {
    if (busy) return;
    applyDraft(undoPiModelMetadata(readDraft(), changes));
    changes = []; undo.hidden = true; status.textContent = t("已撤销本次填充，保留后续手动修改。");
  });
  fill.addEventListener("click", async () => {
    if (busy) return;
    const connection = getConnection();
    if (!connection) return;
    busy = true; fill.disabled = true; undo.disabled = true;
    fill.textContent = t("查询中...");
    try {
      const result = await lookup({ modelId, ...connection });
      // 切换模型/关闭表单/更换连接后，旧查询不再有权修改当前草稿。
      if (!isCurrent() || !same(connection, getConnection())) return;
      const recommendation = result.recommendation;
      const filled = fillPiModelMetadata(readDraft(), recommendation.preset);
      applyDraft(filled.draft);
      changes = [...new Map([...changes, ...filled.changes].map(change => [change.path, change])).values()];
      undo.hidden = !changes.length;
      const match = recommendation.metadataMethod === "provider" ? t("提供方匹配")
        : recommendation.metadataMethod === "base-url" ? t("接口域名匹配")
        : recommendation.metadataMethod === "consensus" ? t("型号精确匹配") : t("未找到精确型号");
      const parts = ["models.dev", match, recommendation.matchedProviderName,
        filled.changes.length ? `${t("已填空字段")}: ${filled.changes.length}` : t("已有设置已保留")].filter(Boolean);
      if (recommendation.price.status !== "reliable") parts.push(t("价格依据不足，未填价格"));
      else if (recommendation.price.method === "consensus") parts.push(`${t("价格来源一致")}: ${recommendation.price.support}/${recommendation.price.total}`);
      else if (recommendation.price.providerName) parts.push(`${t("价格来源")}: ${recommendation.price.providerName}`);
      if (filled.limitConflict) parts.push(t("推荐额度冲突，已保留现有设置"));
      if (result.stale) parts.push(t("使用较早的缓存资料"));
      if (result.fetchedAt && Number.isFinite(Date.parse(result.fetchedAt))) parts.push(new Date(result.fetchedAt).toLocaleString());
      status.textContent = parts.join(" · ");
    } catch {
      if (isCurrent()) status.textContent = t("模型资料暂不可用，请稍后重试或手动填写。");
    } finally {
      busy = false; fill.disabled = false; undo.disabled = false; fill.textContent = t("自动填充");
    }
  });
  return { element, actions };
}

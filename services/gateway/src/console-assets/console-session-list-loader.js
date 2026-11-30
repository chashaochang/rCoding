// 自动取完轻量会话列表；保留服务端每批200条上限，不预加载会话正文。
export function createConsoleSessionListLoader({
  pagination, loadPage, onError, isEnabled = () => true,
  yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0)),
}) {
  const tasks = new Map();
  return function loadAll(visibility, options = {}) {
    const generation = pagination.generation;
    const previous = tasks.get(visibility);
    if (previous?.generation === generation) return previous.promise;
    const task = { generation, promise: null };
    const current = () => isEnabled() && pagination.generation === generation;
    task.promise = (async () => {
      const cursors = new Set();
      let reset = options.reset === true || pagination[visibility].reloadAll === true
        || !pagination[visibility].initialized;
      while (current()) {
        const cursor = reset ? null : pagination[visibility].nextCursor;
        if (cursor) cursors.add(cursor);
        const result = await loadPage(visibility, { reset, limit: 200 });
        if (!current() || !result.applied || result.error) return result;
        const slot = pagination[visibility];
        slot.reloadAll = false;
        if (!slot.hasMore) return result;
        // 异常游标停止并允许重试，不能在后台无限重复请求同一页。
        if (!slot.nextCursor || cursors.has(slot.nextCursor)) {
          slot.reloadAll = true;
          return onError(visibility);
        }
        reset = false;
        await yieldToBrowser();
      }
      return { stale: true };
    })().finally(() => {
      if (tasks.get(visibility) === task) tasks.delete(visibility);
    });
    tasks.set(visibility, task);
    return task.promise;
  };
}

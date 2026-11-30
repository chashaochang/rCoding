const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];

export function reconnectDelayMs(attempt, random = Math.random) {
  const index = Math.max(0, Math.min(RECONNECT_DELAYS_MS.length - 1, Math.trunc(attempt || 0)));
  const base = RECONNECT_DELAYS_MS[index];
  const randomValue = Math.max(0, Math.min(1, Number(random()) || 0));
  return Math.round(base * (0.8 + (randomValue * 0.4)));
}

export function createReconnectState() {
  return {
    attempt: 0,
    generation: 0,
    timer: 0,
    intentionalClose: false,
  };
}

export function beginConnectionGeneration(reconnect) {
  reconnect.generation += 1;
  reconnect.intentionalClose = false;
  return reconnect.generation;
}

export function isCurrentConnectionGeneration(reconnect, generation) {
  return reconnect.generation === generation;
}

export function resetReconnectState(reconnect) {
  reconnect.attempt = 0;
  reconnect.intentionalClose = false;
}

export function invalidateReconnectState(reconnect, clearTimer = globalThis.clearTimeout) {
  reconnect.generation += 1;
  reconnect.intentionalClose = true;
  if (reconnect.timer) {
    clearTimer(reconnect.timer);
    reconnect.timer = 0;
  }
}

export function createLimitedTaskQueue(concurrency = 2) {
  const limit = Math.max(1, Math.trunc(concurrency || 1));
  const pending = [];
  let active = 0;

  function drain() {
    while (active < limit && pending.length > 0) {
      const item = pending.shift();
      active += 1;
      Promise.resolve()
        .then(item.task)
        .then(item.resolve, item.reject)
        .finally(() => {
          active -= 1;
          drain();
        });
    }
  }

  return {
    add(task) {
      return new Promise((resolve, reject) => {
        pending.push({ task, resolve, reject });
        drain();
      });
    },
    get activeCount() {
      return active;
    },
    get pendingCount() {
      return pending.length;
    },
  };
}

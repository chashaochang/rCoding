export class ConsoleTtlCache<T> {
  private cachedValue: T | undefined;
  private cachedAtMs = 0;
  private generation = 0;
  private inFlight:
    | { generation: number; promise: Promise<T> }
    | undefined;

  constructor(private readonly ttlMs: number) {}

  async get(now: Date, load: () => Promise<T>): Promise<T> {
    const nowMs = now.getTime();
    if (
      this.cachedValue !== undefined
      && nowMs - this.cachedAtMs >= 0
      && nowMs - this.cachedAtMs < this.ttlMs
    ) {
      return this.cachedValue;
    }

    if (this.inFlight?.generation === this.generation) {
      return this.inFlight.promise;
    }

    const generation = this.generation;
    const promise = load()
      .then((next) => {
        if (this.generation === generation) {
          this.cachedValue = next;
          this.cachedAtMs = nowMs;
        }
        return next;
      })
      .catch((error: unknown) => {
        if (this.cachedValue !== undefined) {
          return this.cachedValue;
        }
        throw error;
      })
      .finally(() => {
        if (this.inFlight?.promise === promise) {
          this.inFlight = undefined;
        }
      });
    this.inFlight = { generation, promise };
    return promise;
  }

  clear(): void {
    this.generation += 1;
    this.cachedValue = undefined;
    this.cachedAtMs = 0;
    this.inFlight = undefined;
  }
}

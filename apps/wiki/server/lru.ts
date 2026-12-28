/** Keeps recent results of a slow lookup, up to a total weight. Lookups in flight are shared. */
export class Lru<V> {
  private readonly map = new Map<string, { value: Promise<V>; weight: number }>();
  private total = 0;

  constructor(
    private readonly max: number,
    private readonly weigh: (value: V) => number = () => 1,
  ) {}

  get(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.map.get(key);
    if (hit) {
      this.map.delete(key);
      this.map.set(key, hit);
      return hit.value;
    }
    const entry = { value: load(), weight: 0 };
    this.map.set(key, entry);
    entry.value.then(
      (value) => {
        if (this.map.get(key) !== entry) return;
        entry.weight = this.weigh(value);
        this.total += entry.weight;
        this.trim();
      },
      () => {
        if (this.map.get(key) === entry) this.map.delete(key);
      },
    );
    return entry.value;
  }

  private trim() {
    for (const [key, entry] of this.map) {
      if (this.total <= this.max) return;
      // Still loading: its weight is not counted yet.
      if (entry.weight === 0) continue;
      this.map.delete(key);
      this.total -= entry.weight;
    }
  }
}

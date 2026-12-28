/**
 * @fileoverview Bounded, per-client cache for CORDIS and OpenAIRE records.
 * @module services/expiring-cache
 */

/** Keep snapshots of mapped records so no caller can mutate another caller's answer. */
export class ExpiringCache<T> {
  readonly #entries = new Map<string, { expiresAt: number; value: T }>();
  readonly #maxEntries: number;

  constructor(maxEntries: number) {
    this.#maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return;
    // Put back at the end, which is where the most recently used entries are.
    this.#entries.delete(key);
    if (entry.expiresAt <= Date.now()) return;
    this.#entries.set(key, entry);
    return structuredClone(entry.value);
  }

  set(key: string, value: T, ttlMs: number): void {
    this.#entries.delete(key);
    this.#entries.set(key, { value: structuredClone(value), expiresAt: Date.now() + ttlMs });
    const [oldest] = this.#entries.keys();
    if (this.#entries.size > this.#maxEntries && oldest !== undefined) this.#entries.delete(oldest);
  }
}

/**
 * In-memory holder for the vision adapter's API key (ocr-adapters Req 8).
 *
 * The key lives in a closure, so it never appears in `JSON.stringify`,
 * `String()` or an inspected object. It reaches `storage` (for example the
 * browser's `localStorage`) only when the caller passes `remember: true`; a
 * later `set` with `remember: false`, or `clear()`, removes it again. Nothing
 * here logs, and no error message includes the key.
 *
 * Browser-safe: no `node:` imports (Req 1.4).
 *
 * @packageDocumentation
 */

/** The part of the Web Storage API the key store uses; `localStorage` fits. */
export interface StorageLike {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}

export interface KeyStore {
  /** The current key, or `undefined` when none is held. */
  get(): string | undefined
  /**
   * Hold `key` in memory. With `remember: true` and a `storage`, also write
   * it to `storage`; with `remember: false`, remove any stored key (Req 8.2,
   * 8.3).
   */
  set(key: string, o: { remember: boolean }): void
  /** Forget the in-memory key and remove it from `storage` (Req 8.5). */
  clear(): void
}

export interface KeyStoreOptions {
  /** Where a remembered key is kept. Without it the store is memory-only. */
  readonly storage?: StorageLike
  /** The `storage` item name; defaults to {@link DEFAULT_KEY_STORAGE_KEY}. */
  readonly storageKey?: string
}

/** The default `storage` item name for a remembered key (Req 8.3). */
export const DEFAULT_KEY_STORAGE_KEY = 'revenant.visionKey'

/**
 * Create a key store. A key already in `storage` under `storageKey` is read
 * once, here, and returned by `get()` (Req 8.4).
 */
export function createKeyStore(o: KeyStoreOptions = {}): KeyStore {
  const storage = o.storage
  const storageKey = o.storageKey ?? DEFAULT_KEY_STORAGE_KEY
  const stored = storage?.getItem(storageKey)
  let key: string | undefined =
    typeof stored === 'string' && stored !== '' ? stored : undefined

  return Object.freeze({
    get(): string | undefined {
      return key
    },
    set(next: string, opts: { remember: boolean }): void {
      // The message names the problem, never the value.
      if (typeof next !== 'string' || next === '') {
        throw new TypeError('key store: the key must be a non-empty string')
      }
      key = next
      if (storage === undefined) return
      if (opts.remember === true) storage.setItem(storageKey, next)
      else storage.removeItem(storageKey)
    },
    clear(): void {
      key = undefined
      storage?.removeItem(storageKey)
    },
  })
}

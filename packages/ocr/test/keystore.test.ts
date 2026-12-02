/**
 * Key store example tests (ocr-adapters Req 8): every transition, against an
 * in-memory fake of the Web Storage API that records each call.
 */
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_KEY_STORAGE_KEY,
  createKeyStore,
  type StorageLike,
} from '../src/keystore.ts'

const KEY = 'sk-test-0123456789abcdef'

interface FakeStorage extends StorageLike {
  readonly items: Map<string, string>
  readonly calls: string[]
}

function fakeStorage(initial: Record<string, string> = {}): FakeStorage {
  const items = new Map(Object.entries(initial))
  const calls: string[] = []
  return {
    items,
    calls,
    getItem(k) {
      calls.push(`get ${k}`)
      return items.get(k) ?? null
    },
    setItem(k, v) {
      calls.push(`set ${k}`)
      items.set(k, v)
    },
    removeItem(k) {
      calls.push(`remove ${k}`)
      items.delete(k)
    },
  }
}

describe('createKeyStore', () => {
  it('holds no key at first', () => {
    expect(createKeyStore().get()).toBeUndefined()
    expect(createKeyStore({ storage: fakeStorage() }).get()).toBeUndefined()
  })

  it('keeps the key in memory only when remember is false (Req 8.2)', () => {
    const storage = fakeStorage()
    const store = createKeyStore({ storage })
    store.set(KEY, { remember: false })
    expect(store.get()).toBe(KEY)
    expect(storage.items.size).toBe(0)
    expect(storage.calls.filter((c) => c.startsWith('set'))).toEqual([])
  })

  it('works without a storage, even when asked to remember', () => {
    const store = createKeyStore()
    store.set(KEY, { remember: true })
    expect(store.get()).toBe(KEY)
    store.clear()
    expect(store.get()).toBeUndefined()
  })

  it('writes the key under the default storage key on remember (Req 8.3)', () => {
    const storage = fakeStorage()
    createKeyStore({ storage }).set(KEY, { remember: true })
    expect(DEFAULT_KEY_STORAGE_KEY).toBe('revenant.visionKey')
    expect(Object.fromEntries(storage.items)).toEqual({
      'revenant.visionKey': KEY,
    })
  })

  it('writes under a custom storageKey and leaves other items alone', () => {
    const storage = fakeStorage({ other: 'x' })
    const store = createKeyStore({ storage, storageKey: 'custom' })
    store.set(KEY, { remember: true })
    expect(Object.fromEntries(storage.items)).toEqual({ other: 'x', custom: KEY })
    store.clear()
    expect(Object.fromEntries(storage.items)).toEqual({ other: 'x' })
  })

  it('reads a remembered key at creation (Req 8.4)', () => {
    const storage = fakeStorage()
    createKeyStore({ storage }).set(KEY, { remember: true })
    const reloaded = createKeyStore({ storage })
    expect(reloaded.get()).toBe(KEY)
  })

  it('treats an empty stored item as no key', () => {
    const storage = fakeStorage({ [DEFAULT_KEY_STORAGE_KEY]: '' })
    expect(createKeyStore({ storage }).get()).toBeUndefined()
  })

  it('removes a stored key when set again with remember false (Req 8.2)', () => {
    const storage = fakeStorage()
    const store = createKeyStore({ storage })
    store.set(KEY, { remember: true })
    store.set('sk-other', { remember: false })
    expect(store.get()).toBe('sk-other')
    expect(storage.items.has(DEFAULT_KEY_STORAGE_KEY)).toBe(false)
    expect(createKeyStore({ storage }).get()).toBeUndefined()
  })

  it('removes a key remembered by an earlier store on opt-out', () => {
    const storage = fakeStorage({ [DEFAULT_KEY_STORAGE_KEY]: KEY })
    const store = createKeyStore({ storage })
    store.set(KEY, { remember: false })
    expect(store.get()).toBe(KEY)
    expect(storage.items.size).toBe(0)
  })

  it('forgets the key and removes it from storage on clear (Req 8.5)', () => {
    const storage = fakeStorage()
    const store = createKeyStore({ storage })
    store.set(KEY, { remember: true })
    store.clear()
    expect(store.get()).toBeUndefined()
    expect(storage.items.size).toBe(0)
    expect(createKeyStore({ storage }).get()).toBeUndefined()
  })

  it('rejects an empty key without changing state', () => {
    const storage = fakeStorage()
    const store = createKeyStore({ storage })
    store.set(KEY, { remember: true })
    expect(() => store.set('', { remember: true })).toThrow(TypeError)
    expect(store.get()).toBe(KEY)
    expect(storage.items.get(DEFAULT_KEY_STORAGE_KEY)).toBe(KEY)
  })

  it('never exposes the key through serialisation or error messages', () => {
    const store = createKeyStore({ storage: fakeStorage() })
    store.set(KEY, { remember: false })
    expect(JSON.stringify(store)).not.toContain(KEY)
    expect(String(store)).not.toContain(KEY)
    expect(inspect(store, { depth: 5, showHidden: true })).not.toContain(KEY)
    let message = ''
    try {
      store.set(KEY.slice(0, 0), { remember: true })
    } catch (e) {
      message = String(e)
    }
    expect(message).toMatch(/non-empty string/)
    expect(message).not.toContain(KEY)
  })
})

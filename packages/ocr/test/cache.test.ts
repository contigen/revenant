/**
 * Cache example tests (ocr-adapters Req 9.1, 9.3, 9.4, 10.2, 10.5): the key
 * against an independent `node:crypto` SHA-256, `parseCacheEntry` errors,
 * misses for bad or mismatched entries, `readOnly`, and entries without a
 * timestamp.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  cacheKey,
  canonicalJson,
  createCachedAdapter,
  memoryCacheStore,
  parseCacheEntry,
  serializeCacheEntry,
  sha256Hex,
  type CacheEntry,
  type CacheStore,
} from '../src/cache.ts'
import {
  OcrAdapterError,
  type AdapterIdentity,
  type OcrAdapter,
  type OcrImage,
  type OcrPage,
} from '../src/types.ts'

const IMAGE: OcrImage = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  mediaType: 'image/png',
}
const OTHER_IMAGE: OcrImage = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]),
  mediaType: 'image/png',
}
const IDENTITY: AdapterIdentity = { id: 'fake', config: { psm: 6 } }
const PAGE: OcrPage = {
  adapter: 'fake',
  lines: [
    {
      text: '10 X',
      confidence: [0.9, 1, 0.8, 0.5],
      bbox: { x0: 1, y0: 2, x1: 30, y1: 12 },
    },
  ],
  rotationRadians: 0,
}

function nodeSha256(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function countingAdapter(page: OcrPage = PAGE): OcrAdapter & {
  readonly calls: number
} {
  let calls = 0
  return {
    identity: IDENTITY,
    get calls() {
      return calls
    },
    provenance: () => ({ engine: 'fake 1.0.0' }),
    recognize() {
      calls++
      return Promise.resolve(page)
    },
  }
}

function countingStore(store: CacheStore = memoryCacheStore()): CacheStore & {
  readonly puts: string[]
} {
  const puts: string[] = []
  return {
    puts,
    get: key => store.get(key),
    put(key, json) {
      puts.push(key)
      return store.put(key, json)
    },
  }
}

async function entryFor(image: OcrImage): Promise<CacheEntry> {
  return {
    schemaVersion: 1,
    key: await cacheKey(image, IDENTITY, {}),
    identity: IDENTITY,
    options: {},
    image: {
      sha256: nodeSha256(image.bytes),
      byteLength: image.bytes.byteLength,
      mediaType: image.mediaType,
    },
    provenance: { engine: 'fake 1.0.0' },
    page: PAGE,
  }
}

async function rejection(p: Promise<unknown>): Promise<OcrAdapterError> {
  const e: unknown = await p.then(
    () => undefined,
    (err: unknown) => err,
  )
  expect(e).toBeInstanceOf(OcrAdapterError)
  return e as OcrAdapterError
}

function thrown(f: () => unknown): OcrAdapterError {
  try {
    f()
  } catch (e) {
    expect(e).toBeInstanceOf(OcrAdapterError)
    return e as OcrAdapterError
  }
  throw new Error('expected an OcrAdapterError')
}

describe('canonicalJson', () => {
  it('sorts keys by UTF-16 code unit, integer-like keys included', () => {
    expect(canonicalJson({ b: 1, 10: 2, 9: 3, a: { z: 1, y: [2] } })).toBe(
      '{"10":2,"9":3,"a":{"y":[2],"z":1},"b":1}',
    )
  })

  it('omits undefined properties and otherwise matches JSON.stringify', () => {
    const value = { a: undefined, b: [undefined, NaN, 'q"'], c: {} }
    expect(canonicalJson(value)).toBe(JSON.stringify(value))
    expect(canonicalJson(value, 2)).toBe(JSON.stringify(value, null, 2))
  })
})

describe('cacheKey', () => {
  it('matches an independent node:crypto SHA-256 of the canonical JSON (Req 9.1)', async () => {
    const identity: AdapterIdentity = {
      id: 'fake',
      config: { zeta: [true, null], alpha: 1 },
    }
    const imageHex = nodeSha256(IMAGE.bytes)
    expect(await sha256Hex(IMAGE.bytes)).toBe(imageHex)
    const json = `{"adapter":"fake","config":{"alpha":1,"zeta":[true,null]},"image":"${imageHex}","options":{"dpi":300},"v":1}`
    const key = await cacheKey(IMAGE, identity, { dpi: 300 })
    expect(key).toBe(nodeSha256(json))
    expect(key).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('parseCacheEntry', () => {
  it('round-trips a valid entry', async () => {
    const entry = await entryFor(IMAGE)
    expect(parseCacheEntry(serializeCacheEntry(entry))).toEqual(entry)
  })

  it('names schemaVersion when it is not 1 (Req 9.3)', async () => {
    const text = serializeCacheEntry({
      ...(await entryFor(IMAGE)),
      schemaVersion: 2 as 1,
    })
    const e = thrown(() => parseCacheEntry(text))
    expect(e.kind).toBe('response')
    expect(e.detail).toEqual({ field: 'schemaVersion' })
    expect(e.message).toContain('schemaVersion')
  })

  it('names page when it is missing', async () => {
    const { page: _page, ...rest } = await entryFor(IMAGE)
    const e = thrown(() => parseCacheEntry(canonicalJson(rest)))
    expect(e.kind).toBe('response')
    expect(e.detail).toEqual({ field: 'page' })
  })

  it('names the page contract when confidence and text lengths differ', async () => {
    const entry = await entryFor(IMAGE)
    const text = serializeCacheEntry({
      ...entry,
      page: { ...PAGE, lines: [{ ...PAGE.lines[0]!, confidence: [0.5] }] },
    })
    const e = thrown(() => parseCacheEntry(text))
    expect(e.kind).toBe('response')
    expect(e.detail).toEqual({ field: 'page' })
    expect(e.message).toMatch(/line 0: confidence length 1 differs/)
  })

  it('rejects text that is not JSON', () => {
    expect(thrown(() => parseCacheEntry('{')).kind).toBe('response')
  })
})

describe('createCachedAdapter', () => {
  it('throws config without inner or identity (Req 10.2)', () => {
    const e = thrown(() => createCachedAdapter({ store: memoryCacheStore() }))
    expect(e.kind).toBe('config')
  })

  it('answers a miss from inner, then a hit from the store', async () => {
    const inner = countingAdapter()
    const store = memoryCacheStore()
    const cached = createCachedAdapter({ store, inner })
    expect(cached.lastHit).toBeUndefined()
    expect(cached.identity).toBe(IDENTITY)
    expect(cached.provenance()).toEqual({ engine: 'fake 1.0.0' })

    expect(await cached.recognize(IMAGE)).toEqual(PAGE)
    expect(cached.lastHit).toBe(false)
    expect(await cached.recognize(IMAGE)).toEqual(PAGE)
    expect(cached.lastHit).toBe(true)
    expect(inner.calls).toBe(1)
    expect(store.size).toBe(1)
  })

  it('rejects cache-miss carrying the key without inner (Req 10.5)', async () => {
    const cached = createCachedAdapter({
      store: memoryCacheStore(),
      identity: IDENTITY,
    })
    expect(cached.provenance()).toEqual({ source: 'cache' })
    const e = await rejection(cached.recognize(IMAGE))
    const key = await cacheKey(IMAGE, IDENTITY, {})
    expect(e.kind).toBe('cache-miss')
    expect(e.detail).toEqual({ key })
    expect(e.message).toContain(key)
    expect(cached.lastHit).toBe(false)
  })

  it('treats a stored entry whose key differs as a miss', async () => {
    // A copy of another image's entry, filed under this image's key.
    const key = await cacheKey(IMAGE, IDENTITY, {})
    const copied = serializeCacheEntry(await entryFor(OTHER_IMAGE))
    const store = memoryCacheStore({ [key]: copied })

    const e = await rejection(
      createCachedAdapter({ store, identity: IDENTITY }).recognize(IMAGE),
    )
    expect(e.kind).toBe('cache-miss')
    expect(e.detail?.key).toBe(key)

    const inner = countingAdapter()
    const cached = createCachedAdapter({ store, inner })
    await cached.recognize(IMAGE)
    expect(inner.calls).toBe(1)
    expect(cached.lastHit).toBe(false)
    expect(parseCacheEntry((await store.get(key))!).key).toBe(key)
  })

  it('treats a malformed stored entry as a miss naming the bad field', async () => {
    const key = await cacheKey(IMAGE, IDENTITY, {})
    const store = memoryCacheStore({ [key]: '{"schemaVersion":7}' })
    const e = await rejection(
      createCachedAdapter({ store, identity: IDENTITY }).recognize(IMAGE),
    )
    expect(e.kind).toBe('cache-miss')
    expect(String(e.detail?.ignored)).toContain('schemaVersion')
  })

  it('never writes when readOnly', async () => {
    const store = countingStore()
    const inner = countingAdapter()
    const cached = createCachedAdapter({ store, inner, readOnly: true })
    await cached.recognize(IMAGE)
    await cached.recognize(IMAGE, { dpi: 300 })
    expect(inner.calls).toBe(2)
    expect(store.puts).toEqual([])
  })

  it('rejects config for a bad dpi before touching the store', async () => {
    const store = countingStore()
    const cached = createCachedAdapter({ store, inner: countingAdapter() })
    const e = await rejection(cached.recognize(IMAGE, { dpi: 12.5 }))
    expect(e.kind).toBe('config')
    expect(store.puts).toEqual([])
  })

  it('writes entries with no timestamp, identical on a rerun (Req 9.4)', async () => {
    const first = memoryCacheStore()
    const second = memoryCacheStore()
    await createCachedAdapter({ store: first, inner: countingAdapter() }).recognize(IMAGE)
    await new Promise(resolve => setTimeout(resolve, 5))
    await createCachedAdapter({ store: second, inner: countingAdapter() }).recognize(IMAGE)

    const key = await cacheKey(IMAGE, IDENTITY, {})
    const text = (await first.get(key))!
    expect(await second.get(key)).toBe(text)
    expect(text).toBe(serializeCacheEntry(await entryFor(IMAGE)))
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([
      'identity',
      'image',
      'key',
      'options',
      'page',
      'provenance',
      'schemaVersion',
    ])
    expect(text).not.toMatch(/time|date|\d{4}-\d{2}-\d{2}T/i)
  })
})

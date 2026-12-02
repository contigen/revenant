/**
 * The OCR cache (ocr-adapters Req 9, 10).
 *
 * A Cache_Key is the SHA-256 of the canonical JSON of the adapter's identity,
 * the per-call options and the SHA-256 of the image bytes. Hashing the image
 * first and the canonical JSON second needs no length prefixes or
 * separators, and {@link canonicalJson} sorts object keys, so the key does
 * not depend on property order. A Cache_Entry records the key, the inputs,
 * the adapter's provenance and the page, and holds no timestamp, so
 * regenerating an unchanged result writes an identical file.
 *
 * {@link createCachedAdapter} wraps any adapter. It answers from a
 * {@link CacheStore} when the stored entry parses and names the computed
 * key, and otherwise calls the inner adapter (or rejects with `cache-miss`
 * when there is none).
 *
 * Browser-safe: SHA-256 comes from Web Crypto (`crypto.subtle`), which
 * browsers (in secure contexts) and Node 24 both provide; no `node:` imports
 * (Req 1.4).
 *
 * @packageDocumentation
 */
import {
  MAX_DPI,
  MIN_DPI,
  OcrAdapterError,
  checkOcrPage,
  validateRecognizeOptions,
  type AdapterIdentity,
  type OcrAdapter,
  type OcrImage,
  type OcrMediaType,
  type OcrPage,
  type RecognizeOptions,
} from './types.ts'

/**
 * `JSON.stringify` with object keys written in ascending UTF-16 code-unit
 * order at every level (Req 9.2).
 *
 * Everything else follows `JSON.stringify`: `toJSON` is called, boxed
 * primitives are unboxed, properties whose value is `undefined`, a function
 * or a symbol are omitted (and written as `null` inside arrays), non-finite
 * numbers become `null`, a `bigint` or a cycle throws a `TypeError`, and
 * `indent` (clamped to 0–10 spaces) lays the text out the same way. Unlike
 * `JSON.stringify`, integer-like keys such as `"10"` and `"9"` are also
 * sorted as strings, not in the engine's numeric property order.
 *
 * @throws TypeError when `value` itself has no JSON form (for example
 *   `undefined`).
 */
export function canonicalJson(value: unknown, indent?: number): string {
  const gap =
    indent === undefined
      ? ''
      : ' '.repeat(Math.min(10, Math.max(0, Math.floor(indent))))
  const text = writeJson(value, '', gap, '', [])
  if (text === undefined) {
    throw new TypeError(
      `canonicalJson: a value of type ${typeof value} has no JSON form`,
    )
  }
  return text
}

function writeJson(
  input: unknown,
  key: string,
  gap: string,
  outer: string,
  stack: object[],
): string | undefined {
  let value = input
  if (typeof value === 'object' && value !== null) {
    const toJSON = (value as { toJSON?: unknown }).toJSON
    if (typeof toJSON === 'function') value = toJSON.call(value, key)
  }
  if (value instanceof Number) value = Number(value)
  else if (value instanceof String) value = String(value)
  else if (value instanceof Boolean) value = value.valueOf()

  if (value === null) return 'null'
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false'
    case 'string':
      return JSON.stringify(value)
    case 'number':
      return Number.isFinite(value) ? JSON.stringify(value) : 'null'
    case 'bigint':
      throw new TypeError('canonicalJson: a bigint has no JSON form')
    case 'object':
      break
    default:
      // undefined, function, symbol
      return undefined
  }

  const obj = value as object
  if (stack.includes(obj)) {
    throw new TypeError('canonicalJson: the value holds a cycle')
  }
  stack.push(obj)
  const inner = outer + gap
  let parts: string[]
  let open: string
  let close: string
  if (Array.isArray(obj)) {
    open = '['
    close = ']'
    parts = []
    for (let i = 0; i < obj.length; i++) {
      parts.push(
        writeJson(obj[i] as unknown, String(i), gap, inner, stack) ?? 'null',
      )
    }
  } else {
    open = '{'
    close = '}'
    parts = []
    const record = obj as Record<string, unknown>
    // The default sort compares UTF-16 code units (Req 9.2).
    for (const k of Object.keys(record).sort()) {
      const v = writeJson(record[k], k, gap, inner, stack)
      if (v !== undefined) {
        parts.push(`${JSON.stringify(k)}:${gap === '' ? '' : ' '}${v}`)
      }
    }
  }
  stack.pop()
  if (parts.length === 0) return open + close
  if (gap === '') return open + parts.join(',') + close
  return `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${outer}${close}`
}

/**
 * The lowercase hex SHA-256 of `bytes`, computed with Web Crypto.
 *
 * @throws OcrAdapterError of kind `config` when `crypto.subtle` is absent
 *   (for example a browser page served over plain HTTP).
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle === undefined) {
    throw new OcrAdapterError(
      'config',
      'Web Crypto (crypto.subtle) is not available; it needs a secure context',
    )
  }
  // The copy gives `digest` a plain ArrayBuffer-backed view.
  const digest = await subtle.digest('SHA-256', new Uint8Array(bytes))
  let hex = ''
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, '0')
  return hex
}

/**
 * The Cache_Key (Req 9.1): the lowercase hex SHA-256 of the UTF-8 bytes of
 * `canonicalJson({ v: 1, adapter, config, options, image })`, where `image`
 * is the hex SHA-256 of `image.bytes`.
 */
export async function cacheKey(
  image: OcrImage,
  identity: AdapterIdentity,
  options: RecognizeOptions,
): Promise<string> {
  return keyFromImageHash(await sha256Hex(image.bytes), identity, options)
}

function keyFromImageHash(
  imageSha256: string,
  identity: AdapterIdentity,
  options: RecognizeOptions,
): Promise<string> {
  const text = canonicalJson({
    v: 1,
    adapter: identity.id,
    config: identity.config,
    options,
    image: imageSha256,
  })
  return sha256Hex(new TextEncoder().encode(text))
}

/** One cached result, as stored under its Cache_Key (Req 9.4). */
export interface CacheEntry {
  readonly schemaVersion: 1
  readonly key: string
  readonly identity: AdapterIdentity
  readonly options: RecognizeOptions
  readonly image: {
    readonly sha256: string
    readonly byteLength: number
    readonly mediaType: OcrMediaType
  }
  readonly provenance: Readonly<Record<string, string>>
  readonly page: OcrPage
}

/** `canonicalJson` of the entry with two-space indentation and a final line break (Req 9.3). */
export function serializeCacheEntry(e: CacheEntry): string {
  return canonicalJson(e, 2) + '\n'
}

const ENTRY_KEYS = [
  'schemaVersion',
  'key',
  'identity',
  'options',
  'image',
  'provenance',
  'page',
] as const
const IDENTITY_KEYS = ['id', 'config'] as const
const OPTION_KEYS = ['dpi'] as const
const IMAGE_KEYS = ['sha256', 'byteLength', 'mediaType'] as const
const PAGE_KEYS = ['adapter', 'lines', 'rotationRadians'] as const
const LINE_KEYS = ['text', 'confidence', 'bbox'] as const
const BBOX_KEYS = ['x0', 'y0', 'x1', 'y1'] as const
const MEDIA_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp']
const HEX64 = /^[0-9a-f]{64}$/

function bad(field: string, problem: string): never {
  throw new OcrAdapterError(
    'response',
    `cache entry field ${field} ${problem}`,
    { detail: { field } },
  )
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function record(v: unknown, field: string): Record<string, unknown> {
  if (!isRecord(v)) bad(field, 'is missing or not an object')
  return v
}

/** Rejects the first property (in UTF-16 order) that the schema does not name. */
function onlyKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void {
  for (const k of Object.keys(obj).sort()) {
    if (!allowed.includes(k)) {
      bad(path === '' ? k : `${path}.${k}`, 'is not part of the schema')
    }
  }
}

function finite(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    bad(field, 'is missing or not a finite number')
  }
  return v
}

/**
 * Parse and check a stored entry (Req 9.3).
 *
 * The fields are checked in schema order (`schemaVersion`, `key`,
 * `identity`, `options`, `image`, `provenance`, `page`, then the lines one
 * by one), each object's unknown properties after its known ones, and
 * finally the page contract of Req 2.3–2.4 ({@link checkOcrPage}).
 *
 * @throws OcrAdapterError of kind `response` naming the first bad field in
 *   its message and in `detail.field`.
 */
export function parseCacheEntry(text: string): CacheEntry {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (cause) {
    throw new OcrAdapterError('response', 'cache entry is not valid JSON', {
      detail: { field: '(entry)' },
      cause,
    })
  }
  const entry = record(raw, '(entry)')

  if (entry.schemaVersion !== 1) {
    bad('schemaVersion', `is ${String(entry.schemaVersion)}, not 1`)
  }
  if (typeof entry.key !== 'string' || !HEX64.test(entry.key)) {
    bad('key', 'is not 64 lowercase hex digits')
  }

  const identity = record(entry.identity, 'identity')
  if (typeof identity.id !== 'string' || identity.id === '') {
    bad('identity.id', 'is missing or not a non-empty string')
  }
  if (identity.config === undefined) bad('identity.config', 'is missing')
  onlyKeys(identity, IDENTITY_KEYS, 'identity')

  const options = record(entry.options, 'options')
  const dpi = options.dpi
  if (
    dpi !== undefined &&
    (typeof dpi !== 'number' ||
      !Number.isInteger(dpi) ||
      dpi < MIN_DPI ||
      dpi > MAX_DPI)
  ) {
    bad('options.dpi', `is not an integer from ${MIN_DPI} to ${MAX_DPI}`)
  }
  onlyKeys(options, OPTION_KEYS, 'options')

  const image = record(entry.image, 'image')
  if (typeof image.sha256 !== 'string' || !HEX64.test(image.sha256)) {
    bad('image.sha256', 'is not 64 lowercase hex digits')
  }
  const byteLength = image.byteLength
  if (
    typeof byteLength !== 'number' ||
    !Number.isInteger(byteLength) ||
    byteLength < 0
  ) {
    bad('image.byteLength', 'is not a non-negative integer')
  }
  if (
    typeof image.mediaType !== 'string' ||
    !MEDIA_TYPES.includes(image.mediaType)
  ) {
    bad('image.mediaType', 'is not image/png, image/jpeg or image/webp')
  }
  onlyKeys(image, IMAGE_KEYS, 'image')

  const provenance = record(entry.provenance, 'provenance')
  for (const k of Object.keys(provenance).sort()) {
    if (typeof provenance[k] !== 'string') {
      bad(`provenance.${k}`, 'is not a string')
    }
  }

  const page = record(entry.page, 'page')
  if (typeof page.adapter !== 'string') {
    bad('page.adapter', 'is missing or not a string')
  }
  if (!Array.isArray(page.lines))
    bad('page.lines', 'is missing or not an array')
  page.lines.forEach((value: unknown, i: number) => {
    const at = `page.lines[${i}]`
    const line = record(value, at)
    if (typeof line.text !== 'string') {
      bad(`${at}.text`, 'is missing or not a string')
    }
    if (!Array.isArray(line.confidence)) {
      bad(`${at}.confidence`, 'is missing or not an array')
    }
    line.confidence.forEach((c: unknown, j: number) => {
      if (typeof c !== 'number')
        bad(`${at}.confidence[${j}]`, 'is not a number')
    })
    if (line.bbox !== null) {
      const box = record(line.bbox, `${at}.bbox`)
      for (const k of BBOX_KEYS) finite(box[k], `${at}.bbox.${k}`)
      onlyKeys(box, BBOX_KEYS, `${at}.bbox`)
    }
    onlyKeys(line, LINE_KEYS, at)
  })
  finite(page.rotationRadians, 'page.rotationRadians')
  onlyKeys(page, PAGE_KEYS, 'page')

  onlyKeys(entry, ENTRY_KEYS, '')

  const violations = checkOcrPage(page as unknown as OcrPage)
  if (violations.length > 0) {
    bad('page', `breaks the page contract: ${violations[0]}`)
  }
  return entry as unknown as CacheEntry
}

/** Where cache entries live: serialised Cache_Entry text per Cache_Key. */
export interface CacheStore {
  get(key: string): Promise<string | undefined>
  put(key: string, json: string): Promise<void>
}

/** A Cache_Store in memory, optionally pre-filled with `entries` (Req 10.7). */
export function memoryCacheStore(
  entries?: Readonly<Record<string, string>>,
): CacheStore & { readonly size: number } {
  const map = new Map<string, string>(Object.entries(entries ?? {}))
  return {
    get size() {
      return map.size
    },
    get(key) {
      return Promise.resolve(map.get(key))
    },
    put(key, json) {
      map.set(key, json)
      return Promise.resolve()
    },
  }
}

export interface CachedAdapterOptions {
  readonly store: CacheStore
  /** The adapter that answers a miss. Without it, a miss rejects `cache-miss`. */
  readonly inner?: OcrAdapter
  /** The identity of the cached adapter; ignored when `inner` is given. */
  readonly identity?: AdapterIdentity
  /** When true, a miss answered by `inner` is not written to `store`. */
  readonly readOnly?: boolean
}

/**
 * Wrap an adapter with a cache (Req 10.1–10.6).
 *
 * The cached adapter reports the identity of the adapter it caches
 * (`inner`'s, else `identity`), so a cached and a fresh result share a key.
 * On a stored entry that parses and whose `key` equals the computed key, it
 * resolves to the entry's page without calling `inner`. A missing entry, an
 * entry that fails {@link parseCacheEntry} or one naming another key (a
 * renamed or copied file) is a miss: `inner.recognize` runs once and, unless
 * `readOnly`, its entry is written under the key; without `inner` the call
 * rejects with `cache-miss` carrying the key (and the reason a stored entry
 * was ignored). `lastHit` records whether the last call that got as far as
 * the store was a hit; `provenance()` is `inner`'s, else
 * `{ source: 'cache' }`.
 *
 * @throws OcrAdapterError of kind `config` when neither `inner` nor
 *   `identity` is given.
 */
export function createCachedAdapter(
  o: CachedAdapterOptions,
): OcrAdapter & { readonly lastHit: boolean | undefined } {
  const { store, inner, readOnly = false } = o
  const identity = inner?.identity ?? o.identity
  if (identity === undefined) {
    throw new OcrAdapterError(
      'config',
      'createCachedAdapter needs an inner adapter or an identity',
    )
  }
  let lastHit: boolean | undefined

  return {
    identity,
    get lastHit() {
      return lastHit
    },
    provenance() {
      return inner === undefined ? { source: 'cache' } : inner.provenance()
    },
    async recognize(
      image: OcrImage,
      options: RecognizeOptions = {},
    ): Promise<OcrPage> {
      validateRecognizeOptions(options)
      const imageSha256 = await sha256Hex(image.bytes)
      const key = await keyFromImageHash(imageSha256, identity, options)

      const stored = await store.get(key)
      let ignored: string | undefined
      if (stored !== undefined) {
        try {
          const entry = parseCacheEntry(stored)
          if (entry.key === key) {
            lastHit = true
            return entry.page
          }
          ignored = `the stored entry names key ${entry.key}`
        } catch (e) {
          if (!(e instanceof OcrAdapterError)) throw e
          ignored = e.message
        }
      }

      lastHit = false
      if (inner === undefined) {
        throw new OcrAdapterError(
          'cache-miss',
          `no usable cache entry for key ${key}` +
            (ignored === undefined ? '' : `; ${ignored}`),
          {
            detail: ignored === undefined ? { key } : { key, ignored },
          },
        )
      }
      const page = await inner.recognize(image, options)
      if (!readOnly) {
        const entry: CacheEntry = {
          schemaVersion: 1,
          key,
          identity,
          options,
          image: {
            sha256: imageSha256,
            byteLength: image.bytes.byteLength,
            mediaType: image.mediaType,
          },
          provenance: inner.provenance(),
          page,
        }
        await store.put(key, serializeCacheEntry(entry))
      }
      return page
    },
  }
}

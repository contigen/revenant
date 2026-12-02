// Feature: ocr-adapters, Property 3: Cached adapter calls the inner adapter once per distinct key
//
// For any sequence of `recognize` calls drawn from a small set of images and
// options, on a Cached_Adapter over a memory store and a counting fake inner
// adapter, the inner adapter is called exactly once for each distinct
// Cache_Key (zero times when `readOnly` is set and the store was pre-filled),
// every call resolves to a page deep-equal to the inner adapter's page for
// that key, and the Cached_Adapter's identity equals the inner adapter's
// identity. With `readOnly` over an empty store, every call reaches the inner
// adapter and the store stays empty.
//
// **Validates: Requirements 10.3, 10.4, 10.6, 15.3**
// - 10.3: a stored entry for the key answers without calling `inner`.
// - 10.4: a miss calls `inner.recognize` once and stores the entry unless
//   `readOnly` is true.
// - 10.6: the Cached_Adapter reports the identity of the adapter it caches.
// - 15.3: one inner call per distinct key, and every result deep-equals the
//   inner adapter's page for that key.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  cacheKey,
  createCachedAdapter,
  memoryCacheStore,
} from '../../src/cache.ts'
import type {
  AdapterIdentity,
  OcrImage,
  OcrPage,
  RecognizeOptions,
} from '../../src/types.ts'
import {
  adapterId,
  jsonConfig,
  ocrImage,
  recognizeOptions,
} from '../arbitraries.ts'
import {
  countingAdapter,
  createFakeAdapter,
  imageHash,
} from '../helpers/fakes.ts'

const NUM_RUNS = 150

/**
 * The fake inner adapter's page: it depends on the image hash and the `dpi`,
 * so different keys usually give different pages.
 */
function pageOf(hash: string, options: RecognizeOptions, id: string): OcrPage {
  const text = `FAKE ${hash.slice(0, 8)} ${options.dpi ?? '-'}`
  return {
    adapter: id,
    lines: [{ text, confidence: Array.from(text, () => 1), bbox: null }],
    rotationRadians: 0,
  }
}

/** One call: an image and options (`undefined` means "no options"). */
interface Call {
  readonly image: OcrImage
  readonly options: RecognizeOptions | undefined
}

/**
 * An identity, a pool of 1–4 images and 1–3 options (some `undefined`), and
 * a sequence of 1–20 calls drawn from the pools, so keys repeat often (and
 * images with equal bytes but different media types share a key).
 */
const scenario = fc
  .record({
    id: adapterId,
    config: jsonConfig,
    images: fc.array(ocrImage, { minLength: 1, maxLength: 4 }),
    options: fc.array(
      fc.option(recognizeOptions, { nil: undefined, freq: 3 }),
      { minLength: 1, maxLength: 3 },
    ),
  })
  .chain(g =>
    fc
      .array(
        fc.tuple(
          fc.nat({ max: g.images.length - 1 }),
          fc.nat({ max: g.options.length - 1 }),
        ),
        { minLength: 1, maxLength: 20 },
      )
      .map(picks => ({
        identity: { id: g.id, config: g.config } as AdapterIdentity,
        calls: picks.map(
          ([i, j]): Call => ({ image: g.images[i]!, options: g.options[j] }),
        ),
      })),
  )

/** A counting fake inner adapter with the given identity. */
function innerFor(identity: AdapterIdentity) {
  return countingAdapter(
    createFakeAdapter({
      id: identity.id,
      config: identity.config,
      pageFor: (hash, options) => pageOf(hash, options, identity.id),
    }),
  )
}

/** The Cache_Key and the expected page of each call. */
async function expectations(calls: readonly Call[], identity: AdapterIdentity) {
  return Promise.all(
    calls.map(async ({ image, options }) => ({
      key: await cacheKey(image, identity, options ?? {}),
      page: pageOf(await imageHash(image.bytes), options ?? {}, identity.id),
    })),
  )
}

describe('Property 3: Cached adapter calls the inner adapter once per distinct key', () => {
  it('calls the inner adapter once per distinct key and returns its page', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ identity, calls }) => {
        const expected = await expectations(calls, identity)
        const inner = innerFor(identity)
        const store = memoryCacheStore()
        const cached = createCachedAdapter({ store, inner })
        expect(cached.identity).toEqual(inner.identity)

        const seen = new Set<string>()
        for (const [i, { image, options }] of calls.entries()) {
          const page = await cached.recognize(image, options)
          const { key, page: want } = expected[i]!
          expect(page).toEqual(want)
          // A miss exactly on the first occurrence of each key.
          expect(cached.lastHit).toBe(seen.has(key))
          seen.add(key)
          expect(inner.count).toBe(seen.size)
        }
        expect(store.size).toBe(seen.size)

        // A read-only adapter over the filled store never calls its inner.
        const again = innerFor(identity)
        const readOnly = createCachedAdapter({
          store,
          inner: again,
          readOnly: true,
        })
        for (const [i, { image, options }] of calls.entries()) {
          expect(await readOnly.recognize(image, options)).toEqual(
            expected[i]!.page,
          )
          expect(readOnly.lastHit).toBe(true)
        }
        expect(again.count).toBe(0)
        expect(store.size).toBe(seen.size)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('with readOnly over an empty store, calls the inner adapter on every call and stores nothing', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ identity, calls }) => {
        const expected = await expectations(calls, identity)
        const inner = innerFor(identity)
        const store = memoryCacheStore()
        const cached = createCachedAdapter({ store, inner, readOnly: true })
        expect(cached.identity).toEqual(inner.identity)

        for (const [i, { image, options }] of calls.entries()) {
          expect(await cached.recognize(image, options)).toEqual(
            expected[i]!.page,
          )
          expect(cached.lastHit).toBe(false)
        }
        expect(inner.count).toBe(calls.length)
        expect(store.size).toBe(0)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

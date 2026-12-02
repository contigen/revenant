// Feature: ocr-adapters, Property 5: Every adapter's output meets the page contract
//
// For any generated input, the page from a fake adapter returning generated
// valid lines, from a Cached_Adapter over that fake (first and second call),
// from a Vision_Adapter whose fake `fetch` returns a generated transcript, and
// from `fromTesseractPage` over generated Tesseract block data (including
// mismatched symbol counts, empty lines and out-of-range confidences such as
// -5 or 140) passes `checkOcrPage` with no violation.
//
// **Validates: Requirements 2.3, 2.4, 5.6, 5.7, 7.5, 15.5**
// - 2.3: one confidence from 0 to 1 per UTF-16 code unit, no line break in a
//   line's text, and `x0 <= x1`, `y0 <= y1` in every bbox.
// - 2.4: lines that all have a bbox are in reading order.
// - 5.6, 5.7: Tesseract confidences, matched per symbol or taken from the
//   line, are scaled and clamped into 0–1 even when out of range.
// - 7.5: vision lines have no line break and confidence 0.5 per code unit.
// - 15.5: the property itself, for every adapter of the package.
//
// Each adapter goes through the shared `conformance` check
// (`test/helpers/conformance.ts`): invalid options reject with `config`
// before any work, each page meets the contract and names the identity's
// id, and mutating a page does not change the next call's page. The
// Tesseract adapter runs over a fake `createWorker` that answers with the
// generated block data; no real Tesseract, no network.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  checkOcrPage,
  createCachedAdapter,
  createTesseractAdapter,
  createVisionAdapter,
  fromTesseractPage,
  memoryCacheStore,
  type CacheStore,
  type CreateWorkerLike,
  type OcrPage,
  type RecognizeOptions,
  type TesseractPageData,
} from '@revenant/ocr'
import {
  adapterId,
  ocrImage,
  ocrPage,
  recognizeOptions,
  tesseractPage,
  visionTranscript,
} from '../arbitraries.ts'
import { conformance } from '../helpers/conformance.ts'
import {
  createFakeAdapter,
  createFetchSpy,
  chatCompletion,
} from '../helpers/fakes.ts'

const NUM_RUNS = 150

/**
 * Options `recognize` must reject with `config`: a `dpi` outside 70–1200, not
 * an integer, not finite, or not a number at all.
 */
const invalidOptions: fc.Arbitrary<RecognizeOptions> = fc
  .oneof(
    fc.integer({ min: -1_000_000, max: 69 }),
    fc.integer({ min: 1201, max: 1_000_000 }),
    fc
      .double({ min: 70, max: 1200, noNaN: true })
      .filter(d => !Number.isInteger(d)),
    fc.constantFrom(Number.NaN, Infinity, -Infinity),
    fc.constantFrom<unknown>('300', null, true, {}),
  )
  .map(dpi => ({ dpi }) as unknown as RecognizeOptions)

/** Valid options, or none at all. */
const validOptions: fc.Arbitrary<RecognizeOptions | undefined> = fc.option(
  recognizeOptions,
  { nil: undefined },
)

/** A fake adapter that answers every image with a fresh copy of `page`. */
function fakeOver(id: string, page: OcrPage) {
  let pages = 0
  const adapter = createFakeAdapter({
    id,
    pageFor: () => {
      pages++
      return structuredClone(page)
    },
  })
  return { adapter, pages: () => pages }
}

/** A memory store that counts reads and writes. */
function countingStore(): CacheStore & { readonly ops: number } {
  const inner = memoryCacheStore()
  let ops = 0
  return {
    get ops() {
      return ops
    },
    get(key) {
      ops++
      return inner.get(key)
    },
    put(key, json) {
      ops++
      return inner.put(key, json)
    },
  }
}

/** A fake `createWorker` whose worker answers every job with `data`. */
function fakeWorkers(data: TesseractPageData) {
  let calls = 0
  const createWorker: CreateWorkerLike = async () => {
    calls++
    return {
      async setParameters() {
        calls++
      },
      async recognize() {
        calls++
        return { data }
      },
      async terminate() {},
    }
  }
  return { createWorker, calls: () => calls }
}

describe("Property 5: every adapter's output meets the page contract", () => {
  it('a fake adapter returning generated valid lines', async () => {
    await fc.assert(
      fc.asyncProperty(
        adapterId.chain(id => fc.tuple(fc.constant(id), ocrPage(id))),
        ocrImage,
        validOptions,
        invalidOptions,
        async ([id, page], image, options, invalid) => {
          const check = conformance(() => {
            const fake = fakeOver(id, page)
            return { adapter: fake.adapter, work: fake.pages }
          })
          const first = await check({
            image,
            options,
            invalidOptions: invalid,
          })
          expect(first).toStrictEqual(page)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('a cached adapter over the fake, on the first call (miss) and the second (hit)', async () => {
    await fc.assert(
      fc.asyncProperty(
        adapterId.chain(id => fc.tuple(fc.constant(id), ocrPage(id))),
        ocrImage,
        validOptions,
        invalidOptions,
        async ([id, page], image, options, invalid) => {
          let probe: { pages: () => number; lastHit: () => unknown } | undefined
          const check = conformance(() => {
            const fake = fakeOver(id, page)
            const store = countingStore()
            const cached = createCachedAdapter({ store, inner: fake.adapter })
            probe = { pages: fake.pages, lastHit: () => cached.lastHit }
            return { adapter: cached, work: () => store.ops + fake.pages() }
          })
          const first = await check({
            image,
            options,
            invalidOptions: invalid,
          })
          expect(first).toStrictEqual(page)
          // The first call missed and asked the fake; the second was a hit.
          expect(probe?.pages()).toBe(1)
          expect(probe?.lastHit()).toBe(true)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('a vision adapter whose fake fetch returns a generated transcript', async () => {
    await fc.assert(
      fc.asyncProperty(
        visionTranscript,
        ocrImage,
        validOptions,
        invalidOptions,
        async ({ lines, content }, image, options, invalid) => {
          const check = conformance(() => {
            const fetch = createFetchSpy(() => chatCompletion(content))
            const adapter = createVisionAdapter({
              enabled: true,
              apiKey: 'sk-test-fake-key',
              model: 'fake-vision-model',
              fetch,
            })
            return { adapter, work: () => fetch.calls.length }
          })
          const first = await check({
            image,
            options,
            invalidOptions: invalid,
          })
          expect(first.lines.map(l => l.text)).toStrictEqual([...lines])
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('fromTesseractPage and the Tesseract adapter over a fake worker, for generated block data', async () => {
    await fc.assert(
      fc.asyncProperty(
        tesseractPage,
        ocrImage,
        validOptions,
        invalidOptions,
        async (data, image, options, invalid) => {
          expect(checkOcrPage(fromTesseractPage(data))).toStrictEqual([])
          const check = conformance(() => {
            const workers = fakeWorkers(data)
            const adapter = createTesseractAdapter({
              paths: { langPath: '/models/lang', versions: {} },
              createWorker: workers.createWorker,
            })
            return {
              adapter,
              work: workers.calls,
              close: () => adapter.close(),
            }
          })
          const first = await check({
            image,
            options,
            invalidOptions: invalid,
          })
          expect(first).toStrictEqual(fromTesseractPage(data))
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

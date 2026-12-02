// Feature: ocr-adapters, Property 6: No network unless vision is enabled with a key and a model
//
// For any adapter configuration (Tesseract with a fake worker, a fake
// adapter, a Cached_Adapter over either, or a vision configuration in which
// `enabled` is not `true`, the key is empty or the model is empty), building
// the adapter and awaiting `recognize` (or the thrown `config` error) calls
// neither the injected `fetch` spy nor `globalThis.fetch`; and for any vision
// configuration with `enabled: true`, a non-empty key and a non-empty model,
// each uncached `recognize` calls the injected `fetch` exactly once, with the
// URL `<baseUrl>/chat/completions`.
//
// **Validates: Requirements 7.2, 7.3, 16.1, 15.6**
// - 7.2: a vision configuration without `enabled: true`, a key and a model
//   throws `config` at construction, before any `fetch`.
// - 7.3: an enabled vision adapter makes exactly one `POST` to
//   `<baseUrl>/chat/completions` per uncached `recognize`.
// - 16.1: no other configuration reaches the network; `globalThis.fetch` is
//   replaced by a guard for every run and the guard never records a call,
//   and the fake Tesseract worker is never given an `http:` or `https:` URL.
// - 15.6: the property itself, over generated configurations, with and
//   without a Cached_Adapter in front.
import {
  OcrAdapterError,
  createCachedAdapter,
  createTesseractAdapter,
  createVisionAdapter,
  memoryCacheStore,
  type CreateWorkerLike,
  type OcrAdapter,
  type OcrImage,
  type RecognizeOptions,
  type TesseractPageData,
  type TesseractWorkerLike,
} from '@revenant/ocr'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ocrImage, recognizeOptions } from '../arbitraries.ts'
import {
  chatCompletion,
  createFakeAdapter,
  createFetchSpy,
  withFetchGuard,
} from '../helpers/fakes.ts'

const NUM_RUNS = 300

/** The page the fake Tesseract worker answers with. */
const WORKER_PAGE: TesseractPageData = {
  blocks: [
    {
      paragraphs: [
        {
          lines: [
            {
              text: '10 X\n',
              confidence: 80,
              bbox: { x0: 1, y0: 2, x1: 30, y1: 12 },
              words: [
                { symbols: [{ confidence: 90 }, { confidence: 90 }] },
                { symbols: [{ confidence: 90 }] },
              ],
            },
          ],
        },
      ],
    },
  ],
  rotateRadians: 0,
}

/** A fake `createWorker` that records the options of every worker it makes. */
function fakeWorkers() {
  const options: Record<string, unknown>[] = []
  const createWorker: CreateWorkerLike = async (_lang, _oem, o) => {
    options.push(o)
    const worker: TesseractWorkerLike = {
      async setParameters() {},
      async recognize() {
        return { data: WORKER_PAGE }
      },
      async terminate() {},
    }
    return worker
  }
  return { createWorker, options }
}

/** Every string inside `value` (functions and other leaves are skipped). */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(strings)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(strings)
  }
  return []
}

// The valid value of each vision field is drawn half the time, so about one
// vision run in eight is the configuration that may reach the network.

/** The vision `enabled` values, including ones that are truthy but not `true`. */
const enabledFlag = fc.oneof(
  { arbitrary: fc.constant<unknown>(true), weight: 3 },
  { arbitrary: fc.constantFrom<unknown>(false, 'true', undefined), weight: 3 },
)

/** A key that is present, empty or blank. */
const apiKey = fc.oneof(
  { arbitrary: fc.constant('sk-test-fake-key'), weight: 3 },
  { arbitrary: fc.constantFrom('', ' ', '\t \n'), weight: 3 },
)

/** A model that is present, empty or blank. */
const model = fc.oneof(
  { arbitrary: fc.constant('fake-vision-model'), weight: 2 },
  { arbitrary: fc.constantFrom('', '  '), weight: 2 },
)

/** The default base URL, or a non-routable one with or without a trailing `/`. */
const baseUrl = fc.constantFrom(
  undefined,
  'https://vision.invalid/v1',
  'https://vision.invalid/v1/',
)

/** Local or same-origin Tesseract paths; never a URL. */
const tesseractPaths = fc.record({
  langPath: fc.constantFrom('/models/eng', 'assets/tesseract/lang', './lang'),
  workerPath: fc.constantFrom(undefined, '/assets/tesseract/worker.min.js'),
  corePath: fc.constantFrom(undefined, '/assets/tesseract/core'),
})

const scenario = fc.record({
  adapter: fc.constantFrom('vision', 'vision', 'tesseract', 'fake'),
  cached: fc.boolean(),
  vision: fc.record({ enabled: enabledFlag, apiKey, model, baseUrl }),
  paths: tesseractPaths,
  image: ocrImage,
  options: fc.option(recognizeOptions, { nil: undefined }),
  calls: fc.integer({ min: 1, max: 3 }),
})

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never

/** The one configuration that may reach the network (Req 7.2, 16.1). */
function visionAllowed(v: Scenario['vision']): boolean {
  return v.enabled === true && v.apiKey.trim() !== '' && v.model.trim() !== ''
}

/** Whether `build` throws an `OcrAdapterError` of kind `config`. */
function buildOrConfigError(build: () => OcrAdapter): OcrAdapter | 'config' {
  try {
    return build()
  } catch (error) {
    expect(error).toBeInstanceOf(OcrAdapterError)
    expect((error as OcrAdapterError).kind).toBe('config')
    return 'config'
  }
}

describe('Property 6: No network unless vision is enabled with a key and a model', () => {
  it('generates allowed and refused vision configurations, cached and not', () => {
    const sample = fc.sample(scenario, { numRuns: NUM_RUNS, seed: 6 })
    const vision = sample.filter(s => s.adapter === 'vision')
    for (const cached of [true, false]) {
      const runs = vision.filter(s => s.cached === cached)
      expect(runs.some(s => visionAllowed(s.vision))).toBe(true)
      expect(runs.some(s => !visionAllowed(s.vision))).toBe(true)
    }
  })

  it('calls fetch only for an enabled vision adapter with a key and a model, once per uncached recognize', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async s => {
        await withFetchGuard(async guard => {
          const fetch = createFetchSpy(() => chatCompletion('10 X'))
          const workers = fakeWorkers()
          const closers: (() => Promise<void>)[] = []

          const built = buildOrConfigError(() => {
            let inner: OcrAdapter
            if (s.adapter === 'vision') {
              inner = createVisionAdapter({
                // `'true'` and `undefined` are not booleans; they are here
                // to show that only the value `true` enables the adapter.
                enabled: s.vision.enabled as boolean,
                apiKey: s.vision.apiKey,
                model: s.vision.model,
                ...(s.vision.baseUrl === undefined
                  ? {}
                  : { baseUrl: s.vision.baseUrl }),
                fetch,
              })
            } else if (s.adapter === 'tesseract') {
              const tesseract = createTesseractAdapter({
                paths: {
                  langPath: s.paths.langPath,
                  ...(s.paths.workerPath === undefined
                    ? {}
                    : { workerPath: s.paths.workerPath }),
                  ...(s.paths.corePath === undefined
                    ? {}
                    : { corePath: s.paths.corePath }),
                  versions: {},
                },
                createWorker: workers.createWorker,
              })
              closers.push(() => tesseract.close())
              inner = tesseract
            } else {
              inner = createFakeAdapter({
                pageFor: () => ({
                  adapter: 'fake',
                  lines: [
                    { text: '10 X', confidence: [1, 1, 1, 1], bbox: null },
                  ],
                  rotationRadians: 0,
                }),
              })
            }
            return s.cached
              ? createCachedAdapter({ store: memoryCacheStore(), inner })
              : inner
          })

          const allowed = s.adapter === 'vision' && visionAllowed(s.vision)
          if (built === 'config') {
            // Only a vision configuration may be refused, and only one
            // that is not allowed to reach the network.
            expect(s.adapter).toBe('vision')
            expect(allowed).toBe(false)
          } else {
            expect(s.adapter !== 'vision' || allowed).toBe(true)
            const image: OcrImage = s.image
            const options: RecognizeOptions | undefined = s.options
            for (let i = 0; i < s.calls; i++) {
              const page = await built.recognize(image, options)
              expect(page.lines.map(l => l.text)).toStrictEqual(['10 X'])
            }
          }
          for (const close of closers) await close()

          if (allowed) {
            // The cache answers every call after the first.
            expect(fetch.calls).toHaveLength(s.cached ? 1 : s.calls)
            const base = (
              s.vision.baseUrl ?? 'https://api.openai.com/v1'
            ).replace(/\/+$/, '')
            for (const call of fetch.calls) {
              expect(call.url).toBe(`${base}/chat/completions`)
              expect(call.init.method).toBe('POST')
            }
          } else {
            expect(fetch.calls).toHaveLength(0)
          }
          expect(guard.attempts).toHaveLength(0)

          for (const o of workers.options) {
            for (const text of strings(o)) {
              expect(text).not.toMatch(/^\s*https?:/i)
            }
          }
          if (s.adapter === 'tesseract') {
            expect(workers.options).toHaveLength(1)
          }
        })
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

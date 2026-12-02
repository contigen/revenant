// Feature: ocr-adapters, Property 2: Cache key is deterministic, order-blind and input-sensitive
//
// For any image bytes, adapter id, JSON config and Recognize_Options,
// `cacheKey` returns the same 64-character lowercase hex string on repeated
// calls and when the config's and options' object keys are inserted in a
// different order; and changing one byte of the image, the adapter id, any
// config value or the `dpi` gives a different key.
//
// **Validates: Requirements 9.1, 9.2, 15.2**
// - 9.1: the key is the lowercase hex SHA-256 over the image hash, the
//   adapter id, the config and the options.
// - 9.2: `canonicalJson` sorts object keys, so insertion order is ignored.
// - 15.2: equal inputs give equal keys; a different image, adapter id,
//   config or options gives a different key.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { cacheKey, canonicalJson } from '../../src/cache.ts'
import {
  MAX_DPI,
  MIN_DPI,
  type JsonValue,
  type OcrImage,
  type RecognizeOptions,
} from '../../src/types.ts'
import {
  adapterId,
  jsonConfig,
  jsonValue,
  ocrImage,
  recognizeOptions,
  reverseKeys,
} from '../arbitraries.ts'

const NUM_RUNS = 200
const HEX64 = /^[0-9a-f]{64}$/

type Config = { readonly [k: string]: JsonValue }

/** The inputs of one `cacheKey` call. */
const keyInputs = fc.record({
  image: ocrImage,
  id: adapterId,
  config: jsonConfig,
  options: recognizeOptions,
})

/** A copy of the image with fresh byte storage. */
function copyImage(image: OcrImage): OcrImage {
  return { bytes: new Uint8Array(image.bytes), mediaType: image.mediaType }
}

/** The options with their keys inserted in reverse order. */
function reverseOptions(options: RecognizeOptions): RecognizeOptions {
  return Object.fromEntries(Object.entries(options).reverse())
}

/** The image with one byte changed, or one byte added when it is empty. */
function imageVariant(image: OcrImage, at: number, delta: number): OcrImage {
  const bytes = new Uint8Array(image.bytes)
  if (bytes.length === 0) {
    return { bytes: Uint8Array.of(delta), mediaType: image.mediaType }
  }
  const i = at % bytes.length
  bytes[i] = bytes[i]! ^ delta
  return { bytes, mediaType: image.mediaType }
}

/** A different adapter id: `other`, or `id` with a suffix when they match. */
function idVariant(id: string, other: string): string {
  return other === id ? `${id}-x` : other
}

/**
 * The config with one value replaced (or a key added when it is empty). A
 * replacement with the same JSON form is wrapped in an array, which always
 * has a different form.
 */
function configVariant(
  config: Config,
  at: number,
  key: string,
  value: JsonValue,
): Config {
  const keys = Object.keys(config)
  if (keys.length === 0) return { [key]: value }
  const k = keys[at % keys.length]!
  const old = config[k]!
  const next = canonicalJson(value) === canonicalJson(old) ? [value] : value
  return { ...config, [k]: next }
}

/** The options with `dpi` added, or moved to another value in range. */
function optionsVariant(
  options: RecognizeOptions,
  step: number,
): RecognizeOptions {
  const span = MAX_DPI - MIN_DPI + 1
  if (options.dpi === undefined) return { dpi: MIN_DPI + (step % span) }
  // `step % (span - 1) + 1` is 1..span-1, so the new dpi always differs.
  const shift = (step % (span - 1)) + 1
  return { dpi: MIN_DPI + ((options.dpi - MIN_DPI + shift) % span) }
}

const TITLE =
  'Property 2: Cache key is deterministic, order-blind and input-sensitive'

describe(TITLE, () => {
  it('gives one 64-digit hex key for equal and reordered inputs', async () => {
    await fc.assert(
      fc.asyncProperty(keyInputs, async ({ image, id, config, options }) => {
        const key = await cacheKey(image, { id, config }, options)
        expect(key).toMatch(HEX64)
        expect(await cacheKey(image, { id, config }, options)).toBe(key)
        expect(
          await cacheKey(
            copyImage(image),
            { id, config: reverseKeys(config) },
            reverseOptions(options),
          ),
        ).toBe(key)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('changes when one byte of the image changes', async () => {
    await fc.assert(
      fc.asyncProperty(
        keyInputs,
        fc.nat(),
        fc.integer({ min: 1, max: 255 }),
        async ({ image, id, config, options }, at, delta) => {
          const identity = { id, config }
          const key = await cacheKey(image, identity, options)
          const other = imageVariant(image, at, delta)
          expect(await cacheKey(other, identity, options)).not.toBe(key)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('changes when the adapter id changes', async () => {
    await fc.assert(
      fc.asyncProperty(
        keyInputs,
        adapterId,
        async ({ image, id, config, options }, otherId) => {
          const key = await cacheKey(image, { id, config }, options)
          const changed = { id: idVariant(id, otherId), config }
          expect(await cacheKey(image, changed, options)).not.toBe(key)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('changes when a config value changes', async () => {
    await fc.assert(
      fc.asyncProperty(
        keyInputs,
        fc.nat(),
        fc.string({ maxLength: 8 }).filter(k => k !== '__proto__'),
        jsonValue,
        async ({ image, id, config, options }, at, newKey, value) => {
          const key = await cacheKey(image, { id, config }, options)
          const changed = {
            id,
            config: configVariant(config, at, newKey, value),
          }
          expect(await cacheKey(image, changed, options)).not.toBe(key)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('changes when the options change', async () => {
    await fc.assert(
      fc.asyncProperty(
        keyInputs,
        fc.nat(),
        async ({ image, id, config, options }, step) => {
          const identity = { id, config }
          const key = await cacheKey(image, identity, options)
          const other = optionsVariant(options, step)
          expect(await cacheKey(image, identity, other)).not.toBe(key)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

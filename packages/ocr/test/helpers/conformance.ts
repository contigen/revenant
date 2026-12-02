/**
 * A reusable check of the adapter contract (ocr-adapters Property 5; Req 2.3,
 * 2.4, 2.6). Used by `test/properties/p05-adapter-contract.test.ts` with fake
 * engines, and meant for the real-Tesseract OCR_Project test (tasks.md 10.2).
 *
 * `conformance(factory)` returns a check that builds a fresh adapter with
 * `factory` and then, for one image:
 *
 * 1. calls `recognize` with invalid options and expects a rejected promise
 *    (not a synchronous throw) with an {@link OcrAdapterError} of kind
 *    `config`, before any work: the target's `work()` counter is unchanged;
 * 2. calls `recognize` with the valid options and expects a page that passes
 *    {@link checkOcrPage} and whose `adapter` is the identity's `id`;
 * 3. mutates that page deeply (text, confidences, bboxes, the line list, the
 *    adapter id and the rotation), calls `recognize` again with the same
 *    input and expects a page that again meets the contract and deep-equals
 *    the first page as it was before the mutation, so no call hands out an
 *    object a later call shares.
 *
 * The check closes the adapter afterwards when the target has `close`. The
 * second call needs a deterministic engine for the same input, which fake
 * engines are and Tesseract on one worker is.
 */
import { expect } from 'vitest'
import {
  OcrAdapterError,
  checkOcrPage,
  type OcrAdapter,
  type OcrImage,
  type OcrPage,
  type RecognizeOptions,
} from '@revenant/ocr'

/** An adapter under test and probes into its engine. */
export interface ConformanceTarget {
  readonly adapter: OcrAdapter
  /**
   * How much work the adapter has started so far (inner calls, store reads,
   * fetches, worker creations and jobs). A call rejected for its options
   * must leave it unchanged. Absent when the engine cannot be observed.
   */
  readonly work?: () => number
  /** Releases the adapter (a Tesseract worker, for example). */
  readonly close?: () => Promise<void>
}

/** Builds a fresh {@link ConformanceTarget} for one check. */
export type AdapterFactory = () =>
  ConformanceTarget | Promise<ConformanceTarget>

/** The input of one check. */
export interface ConformanceInput {
  readonly image: OcrImage
  /** Valid options; `undefined` calls `recognize(image)`. */
  readonly options?: RecognizeOptions
  /** Options the adapter must reject with `config`; defaults to `{ dpi: 0 }`. */
  readonly invalidOptions?: RecognizeOptions
}

/** The first page of the check, as it was before the check mutated it. */
export type ConformanceResult = OcrPage

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

/** Changes every part of `page` that a shared object would leak. */
function mutate(page: OcrPage): void {
  const p = page as Mutable<OcrPage>
  p.adapter = `${page.adapter}-mutated`
  p.rotationRadians = page.rotationRadians + 1
  const lines = page.lines as Mutable<OcrPage['lines'][number]>[]
  for (const line of lines) {
    line.text = `${line.text}#`
    const confidence = line.confidence as number[]
    confidence.fill(0.25)
    confidence.push(0.25)
    if (line.bbox !== null) {
      const box = line.bbox as { x0: number; y0: number }
      box.x0 -= 1
      box.y0 -= 1
    }
  }
  lines.push({ text: 'MUTATED', confidence: Array(7).fill(1), bbox: null })
}

/** Expects `page` to meet the contract and to name `adapter`'s id. */
function expectConforming(page: OcrPage, adapter: OcrAdapter): void {
  expect(checkOcrPage(page)).toStrictEqual([])
  expect(page.adapter).toBe(adapter.identity.id)
}

/** Expects `recognize(image, invalid)` to reject `config` before any work. */
async function expectConfigRejection(
  target: ConformanceTarget,
  image: OcrImage,
  invalid: RecognizeOptions,
): Promise<void> {
  const before = target.work?.()
  let pending: Promise<OcrPage> | undefined
  expect(() => {
    pending = target.adapter.recognize(image, invalid)
  }).not.toThrow()
  let caught: unknown
  try {
    await pending
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(OcrAdapterError)
  expect((caught as OcrAdapterError).kind).toBe('config')
  expect(target.work?.()).toBe(before)
}

/**
 * Returns a check of the adapter contract for adapters built by `factory`;
 * the check resolves to the first page (unmutated) or fails an assertion.
 */
export function conformance(
  factory: AdapterFactory,
): (input: ConformanceInput) => Promise<ConformanceResult> {
  return async ({ image, options, invalidOptions = { dpi: 0 } }) => {
    const target = await factory()
    try {
      const { adapter } = target
      await expectConfigRejection(target, image, invalidOptions)

      const first = await adapter.recognize(image, options)
      expectConforming(first, adapter)
      const snapshot = structuredClone(first)
      mutate(first)

      const second = await adapter.recognize(image, options)
      expectConforming(second, adapter)
      expect(second).not.toBe(first)
      expect(second).toStrictEqual(snapshot)
      return snapshot
    } finally {
      await target.close?.()
    }
  }
}

/**
 * Type-level test (Req 2.2), checked by `tsc --noEmit` through the package's
 * `test/**\/*.ts` include. Vitest does not run it: its name does not end in
 * `.test.ts`.
 */
import type { RawLine } from '@revenant/repair'
import type { OcrLine } from '../src/types.ts'

type Assert<T extends true> = T

/** An `OcrLine` is assignable to the repair engine's `RawLine`. */
export type _OcrLineIsRawLine = Assert<OcrLine extends RawLine ? true : false>

const line: OcrLine = { text: '10 X', confidence: [1, 1, 1, 1], bbox: null }
export const _raw: RawLine = line

// The reverse does not hold: a `RawLine` lacks `bbox` and may lack
// `confidence`, so the check above is not vacuous.
// @ts-expect-error RawLine is not an OcrLine
export const _notOcr: OcrLine = { text: '10 X' } satisfies RawLine

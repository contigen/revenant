/**
 * Synthetic render tests (ocr-adapters Req 11.3): rendering page 1 of
 * `corpus/page.pdf` at 300 DPI twice gives identical PNG bytes of
 * 2480 × 3508 pixels. Skips with a reason when `@napi-rs/canvas` cannot load.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canvasAvailable } from '@revenant/ocr/node'
import { renderPdfPage } from '../src/render.ts'

const PDF = new URL('../../../corpus/page.pdf', import.meta.url)
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const canvas = await canvasAvailable()

describe.skipIf(!canvas)(
  `renderPdfPage${canvas ? '' : ' (skipped: @napi-rs/canvas does not load on this machine)'}`,
  () => {
    it('renders corpus/page.pdf to the same 2480 x 3508 PNG twice', async () => {
      const pdf = new Uint8Array(readFileSync(PDF))
      const first = await renderPdfPage(pdf, { page: 1, dpi: 300 })
      const second = await renderPdfPage(pdf, { page: 1, dpi: 300 })
      expect([first.width, first.height]).toEqual([2480, 3508])
      expect(Array.from(first.png.subarray(0, 8))).toEqual(PNG_SIGNATURE)
      expect(Buffer.from(second.png).equals(Buffer.from(first.png))).toBe(true)
    }, 60_000)
  },
)

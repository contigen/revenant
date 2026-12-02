/**
 * Wiring smoke test (ocr-adapters Req 1.6, 11.1): the tool resolves its test
 * tooling, its workspace dependencies, pdfjs-dist and @napi-rs/canvas, so
 * Vitest has a file to run before the render and OCR scripts land.
 */
import { describe, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { computeC64Proofreader2 } from '@revenant/dialects'
import * as ocr from '@revenant/ocr'
import * as ocrNode from '@revenant/ocr/node'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
describe('@revenant/corpus-images wiring', () => {
  it('resolves @revenant/ocr and @revenant/ocr/node', () => {
    expect(typeof ocr).toBe('object')
    expect(typeof ocrNode).toBe('object')
  })
  it('resolves @revenant/dialects', () => {
    expect(typeof computeC64Proofreader2.checksum).toBe('function')
  })
  it('resolves pdfjs-dist', () => {
    expect(typeof getDocument).toBe('function')
  })
  it('resolves @napi-rs/canvas', () => {
    const canvas = createCanvas(2, 3)
    expect([canvas.width, canvas.height]).toEqual([2, 3])
  })
})

/**
 * Wiring smoke test (ocr-adapters Req 1.5, 1.6): the app resolves its test
 * tooling and its three workspace dependencies, so Vitest has a file to run
 * before the `repair` command lands.
 */
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 } from '@revenant/dialects'
import * as ocr from '@revenant/ocr'
import { splitRawLine } from '@revenant/repair'
describe('@revenant/photo-to-playable wiring', () => {
  it('resolves @revenant/dialects', () => {
    expect(typeof computeC64Proofreader2.checksum).toBe('function')
  })
  it('resolves @revenant/ocr', () => {
    expect(typeof ocr).toBe('object')
  })
  it('resolves @revenant/repair', () => {
    expect(typeof splitRawLine).toBe('function')
  })
})

/**
 * Wiring smoke test (Req 1.1, 1.3): the package resolves its test tooling,
 * its workspace dependencies and both of its own entry points, so the `unit`
 * project has a file to run before the adapters land.
 */
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { crunch } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { splitRawLine } from '@revenant/repair'
import { renderTruth } from '@revenant/typesetter'
import * as ocr from '@revenant/ocr'
import * as ocrNode from '@revenant/ocr/node'
describe('@revenant/ocr wiring', () => {
  it('resolves fast-check', () => {
    expect(typeof fc.assert).toBe('function')
  })
  it('resolves @revenant/core', () => {
    expect(crunch('PRINT')).toBeInstanceOf(Uint8Array)
  })
  it('resolves @revenant/dialects', () => {
    expect(typeof computeC64Proofreader2.checksum).toBe('function')
  })
  it('resolves @revenant/repair', () => {
    expect(typeof splitRawLine).toBe('function')
  })
  it('resolves @revenant/typesetter', () => {
    expect(typeof renderTruth).toBe('function')
  })
  it('resolves both of its own entry points', () => {
    expect(typeof ocr).toBe('object')
    expect(typeof ocrNode).toBe('object')
  })
})

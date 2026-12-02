/**
 * Wiring smoke test (Req 1.5): the package resolves its test tooling, both
 * workspace dependencies and pdf-lib.
 */
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { crunch } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { PDFDocument } from 'pdf-lib'

describe('@revenant/typesetter wiring', () => {
  it('resolves fast-check', () => {
    expect(typeof fc.assert).toBe('function')
  })

  it('resolves @revenant/core', () => {
    expect(crunch('PRINT')).toBeInstanceOf(Uint8Array)
  })

  it('resolves @revenant/dialects', () => {
    expect(typeof computeC64Proofreader2.id).toBe('string')
    expect(typeof computeC64Proofreader2.checksum).toBe('function')
  })

  it('resolves pdf-lib', () => {
    expect(typeof PDFDocument.create).toBe('function')
  })
})

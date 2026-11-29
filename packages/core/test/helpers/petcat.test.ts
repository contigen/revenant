/**
 * Tests for the petcat parity helpers (Req 12.1, 12.4, 12.5).
 */
import { describe, expect, it } from 'vitest'
import { findPetcat, runPetcat, toPetcatCase } from './petcat'

describe('toPetcatCase', () => {
  it('lowercases letters inside and outside quotes', () => {
    expect(toPetcatCase('PRINT"HI":GOTO 10')).toBe('print"hi":goto 10')
  })

  it('leaves non-letters unchanged', () => {
    expect(toPetcatCase(' 0123456789+-*/^=<>()$%;,.?:"!#&\'@[]')).toBe(
      ' 0123456789+-*/^=<>()$%;,.?:"!#&\'@[]',
    )
    expect(toPetcatCase('')).toBe('')
  })
})

const petcat = findPetcat()

describe.skipIf(!petcat)('runPetcat (petcat found)', () => {
  it('tokenizes one line to a PRG with unshifted letter bytes', () => {
    const prg = runPetcat('10 print"hi"\n', petcat)
    // Load $0801, link, line 10, PRINT "HI", terminator, end marker.
    expect(Array.from(prg.subarray(0, 2))).toEqual([0x01, 0x08])
    expect(Array.from(prg.subarray(4))).toEqual([
      0x0a, 0x00, 0x99, 0x22, 0x48, 0x49, 0x22, 0x00, 0x00, 0x00,
    ])
  })
})

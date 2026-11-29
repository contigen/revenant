/**
 * Tests for the internal `crunchWithMap` source-offset and state map used by
 * the linter (Req 8.1, 8.12).
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  CharsetError,
  CrunchState,
  crunch,
  crunchWithMap,
  type CrunchTrace,
} from '../src/tokenize'
import { KEYWORD_BY_BYTE } from '../src/tokens'
import { mvpString, safeLine } from './arbitraries'

const { Normal: N, Quote: Q, DataTail: D, RemTail: R } = CrunchState

/** Plain-array view of a trace for readable diffs. */
function view(trace: CrunchTrace): {
  bytes: number[]
  offsets: number[]
  states: number[]
} {
  return {
    bytes: Array.from(trace.bytes),
    offsets: Array.from(trace.offsets),
    states: Array.from(trace.states),
  }
}

describe('crunchWithMap', () => {
  it('maps quoted text to the Quote state, including both quotes', () => {
    expect(view(crunchWithMap('A"B"C'))).toEqual({
      bytes: [0x41, 0x22, 0x42, 0x22, 0x43],
      offsets: [0, 1, 2, 3, 4],
      states: [N, Q, Q, Q, N],
    })
  })

  it('maps a DATA tail, with a nested quoted colon, up to the ending colon', () => {
    expect(view(crunchWithMap('DATA 1,"X:Y":PRINT'))).toEqual({
      bytes: [
        0x83, 0x20, 0x31, 0x2c, 0x22, 0x58, 0x3a, 0x59, 0x22, 0x3a, 0x99,
      ],
      offsets: [0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
      states: [N, D, D, D, D, D, D, D, D, N, N],
    })
  })

  it('maps everything after REM to the RemTail state', () => {
    expect(view(crunchWithMap('REM "A":B'))).toEqual({
      bytes: [0x8f, 0x20, 0x22, 0x41, 0x22, 0x3a, 0x42],
      offsets: [0, 3, 4, 5, 6, 7, 8],
      states: [N, R, R, R, R, R, R],
    })
  })

  it("points each keyword byte at its keyword's first character", () => {
    const trace = view(crunchWithMap('PRINT A:GOTO10:?X'))
    expect(trace.bytes).toEqual([
      0x99, 0x20, 0x41, 0x3a, 0x89, 0x31, 0x30, 0x3a, 0x99, 0x58,
    ])
    expect(trace.offsets).toEqual([0, 5, 6, 7, 8, 12, 13, 14, 15, 16])
  })

  it('splits SCORE=1 so the OR token maps to offset 2', () => {
    const trace = view(crunchWithMap('SCORE=1'))
    expect(trace.bytes).toEqual([0x53, 0x43, 0xb0, 0x45, 0xb2, 0x31])
    expect(trace.offsets).toEqual([0, 1, 2, 4, 5, 6])
  })

  it('returns empty arrays for the empty string', () => {
    expect(view(crunchWithMap(''))).toEqual({
      bytes: [],
      offsets: [],
      states: [],
    })
  })

  it('maps all escape-handler bytes to the escape start offset', () => {
    const escapeHandler = (text: string, index: number) =>
      text[index] === '{'
        ? { bytes: [0x93, 0x0d], next: text.indexOf('}', index) + 1 }
        : null
    const trace = view(crunchWithMap('"{CLR}A', { escapeHandler }))
    expect(trace).toEqual({
      bytes: [0x22, 0x93, 0x0d, 0x41],
      offsets: [0, 1, 1, 6],
      states: [Q, Q, Q, Q],
    })
  })

  it('throws CharsetError on input outside MVP_Charset, like crunch', () => {
    let caught: unknown
    try {
      crunchWithMap('PRINT "a"')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(CharsetError)
    expect(caught).toMatchObject({ offset: 7, codePoint: 0x61 })
  })

  // **Validates: Requirements 8.1, 8.12**
  it('agrees with crunch and yields a well-formed map for MVP input', () => {
    fc.assert(
      fc.property(fc.oneof(safeLine, mvpString), text => {
        const trace = crunchWithMap(text)
        expect(Array.from(trace.bytes)).toEqual(Array.from(crunch(text)))
        expect(trace.offsets.length).toBe(trace.bytes.length)
        expect(trace.states.length).toBe(trace.bytes.length)

        for (let k = 0; k < trace.bytes.length; k += 1) {
          const offset = trace.offsets[k] as number
          const byte = trace.bytes[k] as number
          expect(offset).toBeLessThan(text.length)
          if (k > 0) {
            expect(offset).toBeGreaterThanOrEqual(trace.offsets[k - 1] as number)
          }
          if (byte >= 0x80) {
            // Keyword tokens only arise in the Normal state, at the keyword's
            // first character (or at `?` for PRINT).
            expect(trace.states[k]).toBe(N)
            const keyword = KEYWORD_BY_BYTE.get(byte) as string
            const startsKeyword =
              text.startsWith(keyword, offset) ||
              (byte === 0x99 && text[offset] === '?')
            expect(startsKeyword).toBe(true)
          } else {
            // Plain characters are copied verbatim from their offset.
            expect(byte).toBe(text.charCodeAt(offset))
          }
        }
      }),
      { numRuns: 200 },
    )
  })
})

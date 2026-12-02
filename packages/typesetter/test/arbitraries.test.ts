/**
 * Sanity checks for the shared arbitraries (Req 15.3): the valid generators
 * never trip the validator, and each `defect` sample trips exactly its own
 * kind at its own source line.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  TYPED_LIMIT,
  TypesetInputError,
  formatProgram,
  isListingCanonical,
  parseProgram,
  typedLine,
} from '../src/program.ts'
import {
  MAX_LINE_NUMBER,
  MAX_PROGRAM_LINES,
  defect,
  programLines,
  progText,
  title,
} from './arbitraries.ts'

/** The valid-line generator is checked over at least 2000 samples. */
const SANITY_RUNS = { numRuns: 2000 }

/** 2000 programs of up to 120 lines take several seconds, past the 5 s default. */
const SANITY_TIMEOUT_MS = 60_000

function isMvp(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x20 || c > 0x5f) return false
  }
  return true
}

function thrown(source: string): TypesetInputError {
  try {
    parseProgram(source)
  } catch (error) {
    if (error instanceof TypesetInputError) return error
    throw error
  }
  throw new Error('parseProgram did not throw')
}

describe('shared arbitraries', () => {
  it('progText satisfies every Requirement 4 text rule', () => {
    fc.assert(
      fc.property(progText(), text => {
        expect(text.length).toBeGreaterThan(0)
        expect(text.length).toBeLessThanOrEqual(TYPED_LIMIT - 7)
        expect(isMvp(text)).toBe(true)
        expect(text).not.toMatch(/^[ 0-9]/)
        expect(text.endsWith(' ')).toBe(false)
        expect(isListingCanonical(text)).toBe(true)
      }),
      SANITY_RUNS,
    )
  })

  it(
    'programLines never trips the validator',
    () => {
      fc.assert(
        fc.property(programLines, lines => {
          // Plain checks per line and one expect per sample: 2000 programs of
          // up to 120 lines make per-line expect calls the bottleneck.
          const bad = lines.findIndex(
            (line, i) =>
              line.lineNo < 0 ||
              line.lineNo > MAX_LINE_NUMBER ||
              (i > 0 && line.lineNo <= lines[i - 1]!.lineNo) ||
              typedLine(line).length > TYPED_LIMIT,
          )
          expect(bad).toBe(-1)
          expect(lines.length).toBeGreaterThanOrEqual(1)
          expect(lines.length).toBeLessThanOrEqual(MAX_PROGRAM_LINES)
          expect(parseProgram(formatProgram(lines))).toEqual(lines)
        }),
        SANITY_RUNS,
      )
    },
    SANITY_TIMEOUT_MS,
  )

  it('title is 1–40 printable ASCII characters with no leading digit or edge space', () => {
    fc.assert(
      fc.property(title, t => {
        expect(t.length).toBeGreaterThanOrEqual(1)
        expect(t.length).toBeLessThanOrEqual(40)
        expect(t).toMatch(/^[\x20-\x7e]+$/)
        expect(t).not.toMatch(/^[ 0-9]/)
        expect(t.endsWith(' ')).toBe(false)
      }),
      SANITY_RUNS,
    )
  })

  it(
    'each defect throws its own kind at its own source line',
    () => {
      fc.assert(
        fc.property(programLines, defect, (lines, d) => {
          const injected = d.mutate(lines)
          const error = thrown(injected.source)
          expect(error.kind).toBe(d.kind)
          expect(error.sourceLine).toBe(injected.sourceLine)
          if (d.kind === 'charset') {
            expect(error.column).toBe(injected.column)
            expect(error.codePoint).toBe(injected.codePoint)
          }
        }),
        SANITY_RUNS,
      )
    },
    SANITY_TIMEOUT_MS,
  )

  it('defect covers every TypesetInputError kind', () => {
    const kinds = new Set(
      fc.sample(defect, { numRuns: 2000, seed: 1 }).map(d => d.kind),
    )
    expect([...kinds].sort()).toEqual([
      'charset',
      'empty-program',
      'empty-text',
      'leading-digit',
      'leading-space',
      'line-number-range',
      'line-order',
      'not-canonical',
      'syntax',
      'too-long',
      'trailing-space',
    ])
  })
})

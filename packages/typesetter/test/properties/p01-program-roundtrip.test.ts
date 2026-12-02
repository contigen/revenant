// Feature: typesetter-corpus, Property 1: For all Valid_Programs, parseProgram(formatProgram(lines)) deep-equals lines
//
// The identity also runs the other way for canonical sources: a source that
// formatProgram wrote (Typed_Lines, one LF after each) prints back unchanged
// after parsing, so formatProgram(parseProgram(source)) === source.
//
// **Validates: Requirements 4.1, 5.2**
// - 4.1: parsing a Valid_Program returns one Program_Line per text line, in
//   file order, with lineNo the decimal line number and text every character
//   after the single separating space.
// - 5.2: parsing the output of formatProgram returns Program_Lines equal to
//   the input.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { formatProgram, parseProgram } from '../../src/program.ts'
import { programLines } from '../arbitraries.ts'

// Programs run to 120 lines of up to 79 characters, so allow more than
// Vitest's default 5 s per test.
const TIMEOUT_MS = 60_000

describe('Property 1: program parse/format identity', () => {
  it(
    'parseProgram(formatProgram(lines)) deep-equals lines',
    () => {
      fc.assert(
        fc.property(programLines, lines => {
          expect(parseProgram(formatProgram(lines))).toEqual(lines)
        }),
        { numRuns: 200 },
      )
    },
    TIMEOUT_MS,
  )

  it(
    'formatProgram(parseProgram(source)) === source for canonical sources',
    () => {
      fc.assert(
        fc.property(programLines, lines => {
          const source = formatProgram(lines)
          expect(formatProgram(parseProgram(source))).toBe(source)
        }),
        { numRuns: 200 },
      )
    },
    TIMEOUT_MS,
  )
})

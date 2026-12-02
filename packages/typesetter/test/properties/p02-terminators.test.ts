// Feature: typesetter-corpus, Property 2: Line terminators do not change the parse
//
// For all Valid_Programs, parsing the `formatProgram` output with every LF
// rewritten as CRLF returns the same Program_Lines as parsing the LF form.
// The test generalises this: each line gets its own terminator (LF or CRLF),
// and the last terminator may be left off.
//
// **Validates: Requirements 4.2, 5.3**
// - 4.2: LF and CRLF terminators are accepted, as is an optional terminator
//   after the last line.
// - 5.3: the CRLF form of the `formatProgram` output parses to the same
//   Program_Lines as the LF form.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { formatProgram, parseProgram, typedLine } from '../../src/program.ts'
import { programLines } from '../arbitraries.ts'
// Each run parses a program of up to 120 lines three times, so allow more
// than Vitest's default 5 s per test (as Property 1 does).
const TIMEOUT_MS = 60_000

/** A Valid_Program with one terminator per line and a final-terminator flag. */
const terminated = programLines.chain(lines =>
  fc.record({
    lines: fc.constant(lines),
    terminators: fc.array(fc.constantFrom('\n', '\r\n'), {
      minLength: lines.length,
      maxLength: lines.length,
    }),
    finalTerminator: fc.boolean(),
  }),
)

describe('Property 2: line terminators do not change the parse', () => {
  it(
    'any mix of LF and CRLF, with or without a final terminator, parses like the LF form',
    () => {
      fc.assert(
        fc.property(terminated, ({ lines, terminators, finalTerminator }) => {
          const lfForm = formatProgram(lines)
          const expected = parseProgram(lfForm)

          const last = lines.length - 1
          const mixed = lines
            .map((line, i) =>
              i === last && !finalTerminator
                ? typedLine(line)
                : typedLine(line) + (terminators[i] as string),
            )
            .join('')
          expect(parseProgram(mixed)).toEqual(expected)

          // The statement of Req 5.3 itself: every LF rewritten as CRLF.
          expect(parseProgram(lfForm.replaceAll('\n', '\r\n'))).toEqual(
            expected,
          )
        }),
        { numRuns: 200 },
      )
    },
    TIMEOUT_MS,
  )
})

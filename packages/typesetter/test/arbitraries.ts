/**
 * Shared fast-check arbitraries for the typesetter tests (design.md "Shared
 * generators"; Req 15.3).
 *
 * The valid generators satisfy every check of Requirement 4 by construction:
 * MVP_Charset only, Listing_Canonical (`?` only inside closed quotes), no
 * leading space, no leading digit, no trailing space, Typed_Line within
 * {@link TYPED_LIMIT}, strictly increasing line numbers 0–63999. `defect`
 * breaks exactly one of those checks on one line.
 */
import fc from 'fast-check'
import { PI_TEXT, TOKEN_TABLE } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import {
  TYPED_LIMIT,
  typedLine,
  type ProgramLine,
  type TypesetInputErrorKind,
} from '../src/program.ts'

/** Highest BASIC V2 line number. */
export const MAX_LINE_NUMBER = 63999

/** Longest generated program, so multi-page layouts (40 rows a page) occur. */
export const MAX_PROGRAM_LINES = 120

/** The Dialect under test. */
export const plugin = computeC64Proofreader2

/** One character with a code point in `min`–`max`, except the listed ones. */
function charIn(min: number, max: number, excluded = ''): fc.Arbitrary<string> {
  return fc
    .integer({ min, max })
    .map(cp => String.fromCharCode(cp))
    .filter(c => !excluded.includes(c))
}

const DIGITS = '0123456789'

/** A Token_Table keyword spelling, never `PI_TEXT` (outside MVP_Charset). */
const keywordText: fc.Arbitrary<string> = fc.constantFrom(
  ...TOKEN_TABLE.map(e => e.text).filter(t => t !== PI_TEXT),
)

/** A closed `"…"` segment whose payload may hold spaces and `?`. */
const quoted: fc.Arbitrary<string> = fc
  .string({ unit: charIn(0x20, 0x5f, '"'), maxLength: 12 })
  .map(p => `"${p}"`)

/**
 * The first segment of a text: never a space, a digit, `?` or a lone `"`.
 */
const headSegment: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: keywordText, weight: 3 },
  { arbitrary: charIn(0x21, 0x5f, `"?${DIGITS}`), weight: 3 },
  { arbitrary: quoted, weight: 1 },
)

/** A later segment: optional spaces, then a segment that ends in a non-space. */
const bodySegment: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom('', '', '', ' ', '  '),
    fc.oneof(
      { arbitrary: keywordText, weight: 2 },
      { arbitrary: charIn(0x21, 0x5f, '"?'), weight: 5 },
      { arbitrary: quoted, weight: 1 },
    ),
  )
  .map(([spaces, segment]) => spaces + segment)

/**
 * A valid Program_Line text of 1 to `maxLength` characters (Req 4). Every
 * segment ends in a non-space character, and the text is cut only at segment
 * boundaries, so no cut breaks a quote or leaves a trailing space. `?` occurs
 * only inside closed quotes, which makes the text Listing_Canonical.
 */
export function progText(maxLength = TYPED_LIMIT - 7): fc.Arbitrary<string> {
  return (
    fc
      // size 'max' so long texts, up to the budget, are common.
      .tuple(headSegment, fc.array(bodySegment, { maxLength: 30, size: 'max' }))
      .map(([head, body]) => {
        let out = head
        for (const segment of body) {
          if (out.length + segment.length > maxLength) break
          out += segment
        }
        return out
      })
  )
}

/**
 * A Valid_Program: 1 to {@link MAX_PROGRAM_LINES} lines with strictly
 * increasing line numbers in 0–63999, each Typed_Line within
 * {@link TYPED_LIMIT} (the text budget depends on the line number's digits).
 */
export const programLines: fc.Arbitrary<ProgramLine[]> = fc
  // Draw the length first so programs of more than one page (40 rows) are
  // as likely as short ones; fast-check's default size keeps arrays small.
  .integer({ min: 1, max: MAX_PROGRAM_LINES })
  .chain(n =>
    fc.uniqueArray(fc.integer({ min: 0, max: MAX_LINE_NUMBER }), {
      minLength: n,
      maxLength: n,
    }),
  )
  .map(nos => [...nos].sort((a, b) => a - b))
  .chain(nos =>
    fc.tuple(
      ...nos.map(lineNo =>
        progText(TYPED_LIMIT - `${lineNo}`.length - 1).map(
          (text): ProgramLine => ({ lineNo, text }),
        ),
      ),
    ),
  )

/**
 * A valid page title (Req 6.7): 1–40 characters from `$20`–`$7E`, not
 * starting with a digit or a space and not ending with a space.
 */
export const title: fc.Arbitrary<string> = fc
  .tuple(
    charIn(0x21, 0x7e, DIGITS),
    fc.option(
      fc.tuple(
        fc.string({ unit: charIn(0x20, 0x7e), maxLength: 38 }),
        charIn(0x21, 0x7e),
      ),
    ),
  )
  .map(([first, rest]) => (rest === null ? first : first + rest[0] + rest[1]))

/** A Program_File with one injected defect and where the parser must report it. */
export interface DefectiveProgram {
  /** The Program_File text (LF terminators, final LF). */
  readonly source: string
  /** 1-based source line the parser must report. */
  readonly sourceLine: number
  /** Expected 1-based column (`charset` only). */
  readonly column?: number
  /** Expected code point (`charset` only). */
  readonly codePoint?: number
}

/**
 * A `(kind, mutate)` pair: `mutate` turns any Valid_Program into a
 * Program_File in which exactly one line fails the check `kind` and every
 * earlier check of Req 4.11 still passes, so `parseProgram` must throw a
 * TypesetInputError of `kind` at `sourceLine`. Every random choice is drawn
 * up front, so `mutate` is deterministic.
 */
export interface Defect {
  readonly kind: TypesetInputErrorKind
  readonly mutate: (lines: readonly ProgramLine[]) => DefectiveProgram
}

/** Joins source lines with LF and a final LF, as `formatProgram` does. */
function join(rawLines: readonly string[]): string {
  return rawLines.map(l => `${l}\n`).join('')
}

/**
 * Replaces the typed line at `pick % lines.length` with `rewrite(line)` and
 * reports that line.
 */
function rewriteLine(
  pick: number,
  rewrite: (line: ProgramLine) => string,
): (lines: readonly ProgramLine[]) => DefectiveProgram {
  return lines => {
    const k = pick % lines.length
    const raw = lines.map(typedLine)
    raw[k] = rewrite(lines[k] as ProgramLine)
    return { source: join(raw), sourceLine: k + 1 }
  }
}

/** Characters outside MVP_Charset that a Latin-1 decode can yield, minus CR and LF. */
const nonMvpChar: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0x00, max: 0x1f }).filter(c => c !== 0x0a && c !== 0x0d),
  fc.integer({ min: 0x60, max: 0xff }),
)

const charsetDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.nat(), nonMvpChar)
  .map(([pick, at, codePoint]) => ({
    kind: 'charset',
    mutate: lines => {
      const k = pick % lines.length
      const raw = lines.map(typedLine)
      const line = raw[k] as string
      const index = at % (line.length + 1)
      raw[k] =
        line.slice(0, index) +
        String.fromCharCode(codePoint) +
        line.slice(index)
      return {
        source: join(raw),
        sourceLine: k + 1,
        column: index + 1,
        codePoint,
      }
    },
  }))

const syntaxDefect: fc.Arbitrary<Defect> = fc
  .tuple(
    fc.nat(),
    fc.constantFrom('leading-zero', 'no-space', 'no-number', 'empty-line'),
  )
  .map(([pick, variant]) => ({
    kind: 'syntax',
    mutate:
      variant === 'empty-line'
        ? lines => {
            // An empty line before line k (k may equal lines.length, which
            // puts the empty line just before the final terminator).
            const k = pick % (lines.length + 1)
            const raw = lines.map(typedLine)
            raw.splice(k, 0, '')
            return { source: join(raw), sourceLine: k + 1 }
          }
        : rewriteLine(pick, line =>
            variant === 'leading-zero'
              ? `0${typedLine(line)}`
              : variant === 'no-space'
                ? `${line.lineNo}${line.text}`
                : line.text,
          ),
  }))

const emptyTextDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.boolean())
  .map(([pick, withSpace]) => ({
    kind: 'empty-text',
    mutate: rewriteLine(pick, line => `${line.lineNo}${withSpace ? ' ' : ''}`),
  }))

const rangeDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.integer({ min: MAX_LINE_NUMBER + 1, max: 99999 }))
  .map(([pick, lineNo]) => ({
    kind: 'line-number-range',
    mutate: rewriteLine(pick, line => `${lineNo} ${line.text}`),
  }))

const orderDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.nat())
  .map(([pick, down]) => ({
    kind: 'line-order',
    mutate: lines => {
      // Insert after line k a copy of its text under a line number that is
      // equal to or below line k's.
      const k = pick % lines.length
      const line = lines[k] as ProgramLine
      const lineNo = line.lineNo - (down % (line.lineNo + 1))
      const raw = lines.map(typedLine)
      raw.splice(k + 1, 0, `${lineNo} ${line.text}`)
      return { source: join(raw), sourceLine: k + 2 }
    },
  }))

const leadingSpaceDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.integer({ min: 1, max: 3 }))
  .map(([pick, n]) => ({
    kind: 'leading-space',
    mutate: rewriteLine(
      pick,
      line => `${line.lineNo} ${' '.repeat(n)}${line.text}`,
    ),
  }))

const leadingDigitDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), charIn(0x30, 0x39))
  .map(([pick, digit]) => ({
    kind: 'leading-digit',
    mutate: rewriteLine(pick, line => `${line.lineNo} ${digit}${line.text}`),
  }))

const trailingSpaceDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.integer({ min: 1, max: 3 }))
  .map(([pick, n]) => ({
    kind: 'trailing-space',
    mutate: rewriteLine(pick, line => `${typedLine(line)}${' '.repeat(n)}`),
  }))

const tooLongDefect: fc.Arbitrary<Defect> = fc
  .tuple(fc.nat(), fc.integer({ min: 0, max: 20 }), charIn(0x41, 0x5a))
  .map(([pick, extra, letter]) => ({
    kind: 'too-long',
    mutate: rewriteLine(pick, line => {
      const typed = typedLine(line)
      return typed + letter.repeat(TYPED_LIMIT + 1 - typed.length + extra)
    }),
  }))

const notCanonicalDefect: fc.Arbitrary<Defect> = fc.nat().map(pick => ({
  kind: 'not-canonical',
  // A `?` as the first character of the text is always outside quotes, so it
  // crunches to PRINT. Prepend it when the line has room, else replace the
  // first character, so the Typed_Line stays within the limit.
  mutate: rewriteLine(pick, line =>
    typedLine(line).length < TYPED_LIMIT
      ? `${line.lineNo} ?${line.text}`
      : `${line.lineNo} ?${line.text.slice(1)}`,
  ),
}))

const emptyProgramDefect: fc.Arbitrary<Defect> = fc.constant({
  kind: 'empty-program',
  mutate: () => ({ source: '', sourceLine: 1 }),
})

/** Every defect kind of Requirement 4, one kind per sample. */
export const defect: fc.Arbitrary<Defect> = fc.oneof(
  emptyProgramDefect,
  charsetDefect,
  syntaxDefect,
  emptyTextDefect,
  rangeDefect,
  orderDefect,
  leadingSpaceDefect,
  leadingDigitDefect,
  trailingSpaceDefect,
  tooLongDefect,
  notCanonicalDefect,
)

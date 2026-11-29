// Feature: basic-core, Property 17: Lint detects unbalanced parentheses
//
// For all statements built with a known imbalance of `(` vs `)` outside
// quote/DATA/REM, `lint` returns exactly one `unbalanced-paren` error per
// unmatched parenthesis, each at its offset.
//
// Lines are colon-joined statements made of paren-free filler (digits,
// arithmetic operators, `.` and spaces, which can form no keyword, DATA or
// REM), bare `(` and `)`, the `TAB(` / `SPC(` keywords (whose `(` sits at
// token offset + 3), and Quoted_Text holding parens, colons and keyword
// spellings. A statement may end in a DATA_Tail (parens, commas and nested
// quotes with colons, but no bare colon), and the line may end in a REM_Tail
// or an unterminated quote (after a colon when the last statement has a
// DATA_Tail). Parens in Quoted_Text, DATA_Tail and REM_Tail are
// ignored. The expected offsets come from a stack per statement over the
// generated structure, independent of the lint internals.
//
// **Validates: Requirements 8.5**
// - 8.5: one `error` unbalanced-paren issue per `)` with no earlier unmatched
//   `(` in its statement and per `(` still open at the statement's end, at
//   its offset; parens in Quoted_Text, DATA_Tail and REM_Tail are ignored,
//   and statements are delimited by colons outside Quoted_Text and REM_Tail.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lint } from '../../src/lint'

const RUNS = { numRuns: 300 }

/** A parenthesis in Normal state, at `at` within its segment's text. */
interface Paren {
  readonly at: number
  readonly open: boolean
}

/** A piece of source text plus the Normal-state parens it contains. */
interface Segment {
  readonly text: string
  readonly parens: readonly Paren[]
}

interface Statement {
  readonly body: readonly Segment[]
  /** Optional DATA_Tail ending the statement. */
  readonly tail: Segment | null
}

interface Line {
  readonly statements: readonly Statement[]
  /** Optional REM_Tail or unterminated quote ending the line. */
  readonly final: Segment | null
}

const plain = (text: string): Segment => ({ text, parens: [] })

/** Digits, operators, `.` and spaces: no keyword, DATA or REM can form. */
const filler: fc.Arbitrary<Segment> = fc
  .string({
    unit: fc.constantFrom(...'0123456789+-*/. '),
    minLength: 1,
    maxLength: 4,
  })
  .map(plain)

const openParen: Segment = { text: '(', parens: [{ at: 0, open: true }] }
const closeParen: Segment = { text: ')', parens: [{ at: 0, open: false }] }

const keywordParen: fc.Arbitrary<Segment> = fc
  .constantFrom('TAB(', 'SPC(')
  .map(text => ({ text, parens: [{ at: 3, open: true }] }))

/** Text that is ignored in Quoted_Text and REM_Tail: parens, colons, keywords. */
const ignoredText = (pieces: readonly string[]): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...pieces), { maxLength: 6 })
    .map(parts => parts.join(''))

const quoteBody = ignoredText(['(', ')', ':', ' ', '1', 'A', 'REM', 'DATA'])

const quoted: fc.Arbitrary<Segment> = quoteBody.map(c => plain(`"${c}"`))

/** DATA_Tail: no bare colon, so it runs to the statement-ending colon. */
const dataTail: fc.Arbitrary<Segment> = fc
  .array(
    fc.oneof(
      fc.constantFrom('(', ')', ' ', '1', ',', 'A', 'REM', 'TAB('),
      quoteBody.map(c => `"${c}"`),
    ),
    { maxLength: 6 },
  )
  .map(parts => plain(`DATA${parts.join('')}`))

const remTail: fc.Arbitrary<Segment> = fc
  .string({ unit: fc.constantFrom(...'():" 1A'), maxLength: 8 })
  .map(c => plain(`REM${c}`))

const unterminatedQuote: fc.Arbitrary<Segment> = quoteBody.map(c =>
  plain(`"${c}`),
)

const bodySegment: fc.Arbitrary<Segment> = fc.oneof(
  { weight: 3, arbitrary: filler },
  { weight: 4, arbitrary: fc.constant(openParen) },
  { weight: 4, arbitrary: fc.constant(closeParen) },
  { weight: 1, arbitrary: keywordParen },
  { weight: 1, arbitrary: quoted },
)

const statement: fc.Arbitrary<Statement> = fc.record({
  body: fc.array(bodySegment, { maxLength: 10 }),
  tail: fc.option(dataTail, { freq: 4 }),
})

const line: fc.Arbitrary<Line> = fc.record({
  statements: fc.array(statement, { minLength: 1, maxLength: 4 }),
  final: fc.option(fc.oneof(remTail, unterminatedQuote), { freq: 3 }),
})

function render({ statements, final }: Line): string {
  const text = statements
    .map(s =>
      [...s.body, ...(s.tail ? [s.tail] : [])].map(g => g.text).join(''),
    )
    .join(':')
  if (final === null) {
    return text
  }
  // After a DATA_Tail, `REM` would be DATA text and a colon in it would end
  // the DATA_Tail, so start the final tail in a new statement.
  const lastHasTail = statements[statements.length - 1]?.tail != null
  return text + (lastHasTail ? ':' : '') + final.text
}

/** Reference: a stack per statement over the generated Normal-state parens. */
function expectedOffsets({ statements }: Line): number[] {
  const unmatched: number[] = []
  let pos = 0
  for (const s of statements) {
    const open: number[] = []
    for (const segment of [...s.body, ...(s.tail ? [s.tail] : [])]) {
      for (const paren of segment.parens) {
        const offset = pos + paren.at
        if (paren.open) {
          open.push(offset)
        } else if (open.pop() === undefined) {
          unmatched.push(offset)
        }
      }
      pos += segment.text.length
    }
    unmatched.push(...open)
    pos += 1 // the statement-separating colon
  }
  return unmatched.sort((a, b) => a - b)
}

describe('Property 17: Lint detects unbalanced parentheses', () => {
  it('reports one unbalanced-paren error per unmatched paren, at its offset', () => {
    fc.assert(
      fc.property(line, generated => {
        const text = render(generated)
        const issues = lint(text).filter(
          issue => issue.category === 'unbalanced-paren',
        )
        expect(issues.map(issue => issue.offset)).toEqual(
          expectedOffsets(generated),
        )
        for (const issue of issues) {
          expect(issue.severity).toBe('error')
        }
      }),
      RUNS,
    )
  })
})

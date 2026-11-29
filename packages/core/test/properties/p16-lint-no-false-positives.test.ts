// Feature: basic-core, Property 16: Lint produces no false positives on well-formed lines
//
// For all lines that the tokenizer accepts and that contain none of the
// defect conditions (balanced parentheses per statement, an even quote count
// before any REM, no doubled colons, valid variable usage), `lint` returns an
// empty list.
//
// The lines come from a dedicated well-formed-line generator instead of a
// filtered `safeLine`: assignments (optionally with LET or an array index) to
// letter-led variable names that crunch to literal letters and digits only,
// with an optional `$`/`%` suffix sometimes preceded by spaces (`A $=1`),
// PRINT (or `?`) of quoted strings, balanced parenthesised expressions,
// function calls, TAB( and SPC(, IF ... THEN, FOR ... TO ... STEP, NEXT,
// GOTO / GOSUB, DATA tails (anywhere) and a REM tail (last statement only),
// joined by single colons with an optional single leading or trailing colon.
//
// **Validates: Requirements 8.2, 8.10**
// - 8.10: a statement-leading variable name may have spaces between its
//   letter/digit run and its `$`/`%` suffix (`A $=1`) and still lint clean.
// - 8.2: when the Tokenizer accepts the text and none of the conditions in
//   criteria 4–8 and 10 hold, the Linter returns an empty list, including the
//   empty string, a leading or trailing colon, and parentheses, `$`, `%`,
//   colons or quotes inside Quoted_Text, DATA_Tail or REM_Tail.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lint } from '../../src/lint'
import { crunch } from '../../src/tokenize'

const RUNS = { numRuns: 300 }

/** One MVP_Charset character ($20–$5F) not in `excluded`. */
function mvpCharExcept(excluded: string): fc.Arbitrary<string> {
  return fc
    .integer({ min: 0x20, max: 0x5f })
    .map(cp => String.fromCharCode(cp))
    .filter(c => !excluded.includes(c))
}

const letter = fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
const digit = fc.constantFrom(...'0123456789')
/** Zero or one space, for optional spacing where BASIC allows it. */
const sp = fc.constantFrom('', ' ')

/**
 * Variable name: a letter, an optional letter or digit, and an optional `$`
 * or `%` suffix, kept only if it crunches to literal bytes (no keyword token
 * such as `TO`, `FN`, `IF`, `ON`, `OR` or `GO` inside the name). Wherever the
 * generator places a name, the neighbouring characters are non-letters
 * (operators, parentheses, punctuation, spaces) or an already-matched keyword,
 * so no keyword can form across the name's boundary.
 *
 * When a suffix is present, 0–2 spaces may separate it from the letter/digit
 * run (`A $`, `B1  %`), which the C64 ignores (Req 8.8, 8.10). The spaces go
 * only before the suffix, never inside the run, and a space cannot complete a
 * keyword match, so the crunch filter's verdict is unchanged by them.
 */
const varName: fc.Arbitrary<string> = fc
  .tuple(
    letter,
    fc.option(fc.oneof(letter, digit), { nil: '' }),
    fc.constantFrom('', '', '$', '%'),
    fc.constantFrom('', '', '', ' ', '  '),
  )
  .map(([a, b, suffix, gap]) => a + b + (suffix === '' ? '' : gap + suffix))
  .filter(name => crunch(name).every(byte => byte < 0x80))

/** Unsigned numeric literal: an integer or a simple decimal. */
const numberLit: fc.Arbitrary<string> = fc.oneof(
  fc.nat({ max: 65535 }).map(String),
  fc
    .tuple(fc.nat({ max: 999 }), fc.nat({ max: 99 }))
    .map(([i, f]) => `${i}.${f}`),
  fc.nat({ max: 99 }).map(f => `.${f}`),
)

/** Quote payload: any MVP_Charset text without `"`, so `:`, `(`, `?` occur. */
const quotePayload = fc.string({ unit: mvpCharExcept('"'), maxLength: 16 })
const quoted = quotePayload.map(p => `"${p}"`)

const ARITH_OPS = ['+', '-', '*', '/', '^'] as const
/** Letter-spelled operators always get spaces on both sides. */
const WORD_OPS = [' AND ', ' OR '] as const
const REL_OPS = ['=', '<', '>', '<>', '<=', '>='] as const
const FUNCS_1 = [
  'INT',
  'ABS',
  'SGN',
  'SQR',
  'RND',
  'LEN',
  'CHR$',
  'STR$',
  'ASC',
  'VAL',
  'PEEK',
  'SIN',
  'COS',
] as const

/** Expressions with balanced parentheses, depth-limited. */
const { expr } = fc.letrec<{ expr: string }>(tie => ({
  expr: fc.oneof(
    { maxDepth: 3, depthIdentifier: 'expr' },
    // Depth limit falls back to the first (non-recursive) branch.
    fc.oneof(numberLit, varName, quoted),
    fc
      .tuple(
        tie('expr'),
        sp,
        fc.oneof(fc.constantFrom(...ARITH_OPS), fc.constantFrom(...WORD_OPS)),
        sp,
        tie('expr'),
      )
      .map(parts => parts.join('')),
    tie('expr').map(e => `(${e})`),
    fc
      .tuple(fc.constantFrom(...FUNCS_1), tie('expr'))
      .map(([f, e]) => `${f}(${e})`),
    fc
      .tuple(fc.constantFrom('LEFT$', 'RIGHT$'), tie('expr'), tie('expr'))
      .map(([f, a, b]) => `${f}(${a},${b})`),
    fc.tuple(varName, tie('expr')).map(([name, index]) => `${name}(${index})`),
    tie('expr').map(e => `-${e}`),
    tie('expr').map(e => `NOT ${e}`),
  ),
}))

/** Assignment target: a name, optionally with one array index. */
const target: fc.Arbitrary<string> = fc.oneof(
  varName,
  fc.tuple(varName, expr).map(([name, index]) => `${name}(${index})`),
)

const assignment: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('', 'LET ', 'LET'), target, sp, sp, expr)
  .map(([let_, t, s1, s2, e]) => `${let_}${t}${s1}=${s2}${e}`)

const printItem: fc.Arbitrary<string> = fc.oneof(
  quoted,
  expr,
  expr.map(e => `TAB(${e})`),
  expr.map(e => `SPC(${e})`),
)

const printStmt: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom('PRINT', 'PRINT ', '?'),
    fc.array(fc.tuple(printItem, fc.constantFrom(';', ',', ' ; ')), {
      maxLength: 4,
    }),
    fc.option(printItem, { nil: '' }),
  )
  .map(
    ([kw, items, last]) =>
      kw + items.map(([item, sep]) => item + sep).join('') + last,
  )

const lineNumber = fc.nat({ max: 63999 }).map(String)

const jumpStmt: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('GOTO', 'GOTO ', 'GOSUB ', 'GO TO '), lineNumber)
  .map(([kw, n]) => kw + n)

const forStmt: fc.Arbitrary<string> = fc
  .tuple(
    varName.filter(n => !n.endsWith('$')),
    expr,
    expr,
    fc.option(expr, { nil: null }),
  )
  .map(
    ([v, from, to, step]) =>
      `FOR ${v}=${from} TO ${to}` + (step === null ? '' : ` STEP ${step}`),
  )

const nextStmt: fc.Arbitrary<string> = fc.oneof(
  fc.constant('NEXT'),
  fc
    .array(varName, { minLength: 1, maxLength: 3 })
    .map(names => `NEXT ${names.join(',')}`),
)

const simpleStmt: fc.Arbitrary<string> = fc.constantFrom(
  'END',
  'RETURN',
  'STOP',
  'CLR',
)

const ifStmt: fc.Arbitrary<string> = fc
  .tuple(
    expr,
    fc.constantFrom(...REL_OPS),
    expr,
    fc.oneof(lineNumber, assignment, printStmt),
  )
  .map(([a, op, b, then]) => `IF ${a}${op}${b} THEN ${then}`)

/**
 * DATA tail: comma-separated items, each either unquoted (no `:` or `"`, so
 * the tail ends only at the next statement colon) or quoted (payload without
 * `"`, which may contain `:`, `(`, `$`, `%`).
 */
const dataItem: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: mvpCharExcept(':",'), maxLength: 8 }),
  quoted,
)
const dataStmt: fc.Arbitrary<string> = fc
  .array(dataItem, { minLength: 1, maxLength: 4 })
  .map(items => `DATA ${items.join(',')}`)

/** REM tail: anything in MVP_Charset, including `"`, `:` and parentheses. */
const remStmt: fc.Arbitrary<string> = fc
  .string({ unit: mvpCharExcept(''), maxLength: 20 })
  .map(tail => `REM${tail}`)

/** Any statement that may appear before another one. */
const midStmt: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: assignment, weight: 4 },
  { arbitrary: printStmt, weight: 3 },
  { arbitrary: ifStmt, weight: 2 },
  { arbitrary: dataStmt, weight: 2 },
  { arbitrary: forStmt, weight: 1 },
  { arbitrary: nextStmt, weight: 1 },
  { arbitrary: jumpStmt, weight: 1 },
  { arbitrary: simpleStmt, weight: 1 },
)

/**
 * A well-formed line: 0–5 statements joined by single colons (optionally
 * spaced), an optional REM as the last statement, and an optional single
 * leading and trailing colon. With no statements at all, at most one colon is
 * emitted, so `::` never appears.
 */
const wellFormedLine: fc.Arbitrary<string> = fc
  .tuple(
    fc.array(midStmt, { maxLength: 5 }),
    fc.option(remStmt, { nil: null, freq: 3 }),
    fc.constantFrom(':', ' : ', ': ', ' :'),
    fc.boolean(),
    fc.boolean(),
  )
  .map(([stmts, rem, sep, leading, trailing]) => {
    const all = rem === null ? stmts : [...stmts, rem]
    if (all.length === 0) {
      return leading || trailing ? ':' : ''
    }
    const body = all.join(sep)
    // A trailing colon after a REM would be REM_Tail text; harmless either way.
    return (leading ? ':' : '') + body + (trailing ? ':' : '')
  })

describe('Property 16: Lint produces no false positives on well-formed lines', () => {
  it('the generator emits names with spaces before the type suffix', () => {
    const names = fc.sample(varName, { numRuns: 500, seed: 16 })
    expect(names.some(n => / [$%]$/.test(n))).toBe(true)
    expect(names.some(n => /[A-Z0-9][$%]$/.test(n))).toBe(true)
  })

  it('lint returns no issues for any well-formed line', () => {
    fc.assert(
      fc.property(wellFormedLine, line => {
        expect(lint(line)).toEqual([])
      }),
      RUNS,
    )
  })
})

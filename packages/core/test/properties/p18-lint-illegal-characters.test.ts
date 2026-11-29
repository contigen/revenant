// Feature: basic-core, Property 18: For all strings with k characters outside MVP_Charset placed at known offsets (including inside quotes/DATA/REM), lint returns exactly k illegal-character errors at those offsets and no tokenize-failure issue.
// **Validates: Requirements 8.6**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lint } from '../../src/lint'
import { mvpChar, mvpString, safeLine } from '../arbitraries'

const RUNS = { numRuns: 200 }

/**
 * One character outside MVP_Charset (`$20`–`$5F`): lowercase letters, the
 * printable ASCII above `$5F`, DEL, control characters, `π`, other BMP code
 * points above `$7F`, and astral code points such as emoji. Surrogates
 * (`$D800`–`$DFFF`) are excluded, so every offender is one whole code point
 * and two adjacent offenders never combine into a different pair.
 */
const offender: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0x61, max: 0x7a }).map(cp => String.fromCharCode(cp)),
  fc.constantFrom('{', '}', '`', '|', '~', '\x7f', '\t', '\r', '\n', 'π'),
  fc.integer({ min: 0x00, max: 0x1f }).map(cp => String.fromCharCode(cp)),
  fc
    .integer({ min: 0x80, max: 0xffff })
    .filter(cp => cp < 0xd800 || cp > 0xdfff)
    .map(cp => String.fromCharCode(cp)),
  fc
    .integer({ min: 0x10000, max: 0x10ffff })
    .map(cp => String.fromCodePoint(cp)),
  fc.constantFrom('😀', '🚀', '👍'),
)

const payload = fc.string({ unit: mvpChar, maxLength: 30 })
const quotePayload = fc.string({
  unit: mvpChar.filter(c => c !== '"'),
  maxLength: 30,
})

/**
 * An all-MVP_Charset base line plus the lowest insertion position. Template
 * bases put every insertion at or after the opening `"`, `DATA ` or `REM `,
 * so offenders land inside Quoted_Text, a DATA_Tail or a REM_Tail.
 */
interface Base {
  readonly text: string
  readonly minPos: number
}

function template(
  prefix: string,
  body: fc.Arbitrary<string>,
  suffix = '',
): fc.Arbitrary<Base> {
  return body.map(p => ({ text: prefix + p + suffix, minPos: prefix.length }))
}

const base: fc.Arbitrary<Base> = fc.oneof(
  mvpString.map(text => ({ text, minPos: 0 })),
  safeLine.map(text => ({ text, minPos: 0 })),
  template('PRINT"', quotePayload, '"'),
  template('PRINT"', quotePayload),
  template('DATA ', payload),
  template('A=1:DATA ', payload, ':B=2'),
  template('REM ', payload),
  template('X=5:REM ', payload),
)

/** Base, k = 1–5 offenders, and k sorted insertion positions in the base. */
const scenario = base.chain(b =>
  fc.record({
    base: fc.constant(b),
    inserts: fc
      .array(
        fc.tuple(fc.integer({ min: b.minPos, max: b.text.length }), offender),
        { minLength: 1, maxLength: 5 },
      )
      .map(list => [...list].sort((x, y) => x[0] - y[0])),
  }),
)

/**
 * Insert each offender at its base position (ties keep generation order) and
 * return the text plus each offender's UTF-16 offset in it.
 */
function insertAll(
  text: string,
  inserts: readonly (readonly [number, string])[],
): { text: string; offsets: number[] } {
  let out = ''
  let cursor = 0
  const offsets: number[] = []
  for (const [pos, bad] of inserts) {
    out += text.slice(cursor, pos)
    cursor = pos
    offsets.push(out.length)
    out += bad
  }
  out += text.slice(cursor)
  return { text: out, offsets }
}

describe('Property 18: lint detects illegal characters (Req 8.6)', () => {
  it('reports one illegal-character error per offender at its offset and no tokenize-failure', () => {
    fc.assert(
      fc.property(scenario, ({ base: b, inserts }) => {
        const { text, offsets } = insertAll(b.text, inserts)
        const issues = lint(text)
        const illegal = issues.filter(i => i.category === 'illegal-character')
        expect(illegal.map(i => i.offset)).toEqual(offsets)
        for (const issue of illegal) {
          expect(issue.severity).toBe('error')
        }
        expect(issues.some(i => i.category === 'tokenize-failure')).toBe(false)
      }),
      RUNS,
    )
  })

  it('counts an emoji as one character at its high surrogate', () => {
    const offsets = lint('PRINT"a😀b"')
      .filter(i => i.category === 'illegal-character')
      .map(i => i.offset)
    expect(offsets).toEqual([6, 7, 9])
  })
})

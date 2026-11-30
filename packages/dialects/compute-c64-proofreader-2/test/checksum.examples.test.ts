/**
 * Hand-checked checksum examples (Req 9.7, 12.4).
 *
 * Every expected code here was recorded from the genuine Proofreader through
 * the oracle; none is invented. Each line is Revenant's own text, not a
 * magazine listing.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CODE_ALPHABET, CODE_LENGTH, checksum } from '../checksum'

interface OracleExample {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

// Provenance: see the `provenance` header of `fixtures/oracle-examples.json`
// (x64sc VICE 3.10, stock VICE ROMs, 2026-11-29, three fresh emulator
// sessions with identical codes; docs/decisions.md entry "2026-11-29:
// Proofreader algorithm study").
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/oracle-examples.json', import.meta.url), 'utf8'),
) as { readonly provenance: unknown; readonly examples: readonly OracleExample[] }

describe('checksum: recorded oracle examples', () => {
  it('has a provenance header and examples', () => {
    expect(fixture.provenance).toBeTypeOf('object')
    expect(fixture.examples.length).toBeGreaterThan(0)
  })

  it.each(fixture.examples.map((e) => [e.lineNo, e.text, e.code] as const))(
    'checksum(%i, %j) is %s',
    (lineNo, text, code) => {
      expect(checksum(lineNo, text)).toBe(code)
    },
  )
})

describe('checksum: docs/algorithm.md worked examples', () => {
  // docs/algorithm.md, "Worked example": total 4168 ($1048), $48 XOR $10 = $58,
  // low nibble 8 -> J, high nibble 5 -> F. The oracle showed JF.
  it('10 PRINT "HI" is JF', () => {
    expect(checksum(10, 'PRINT "HI"')).toBe('JF')
  })

  // docs/algorithm.md, "Worked example": the total wraps four times and ends at
  // 16458 ($404A), $4A XOR $40 = $0A -> M then A. The oracle showed MA.
  it('9000 REM followed by 70 Zs wraps past 65535 and is MA', () => {
    expect(checksum(9000, 'REM ' + 'Z'.repeat(70))).toBe('MA')
  })
})

describe('checksum: code shape and constants', () => {
  it('exports a two-letter, 16-character alphabet', () => {
    expect(CODE_LENGTH).toBe(2)
    expect(CODE_ALPHABET).toBe('ABCDEFGHJKMPQRSX')
  })
})

/**
 * Example tests for the detokenizer (Req 4.1–4.7). Totality over arbitrary
 * bytes is covered by Property 7 in
 * `properties/p07-detokenize-totality.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { detokenize } from '../src/detokenize'
import { PI_TEXT } from '../src/tokens'

/** Build a line body from byte values. */
const bytes = (...values: number[]): Uint8Array => new Uint8Array(values)

describe('detokenize keywords outside quotes (Req 4.1)', () => {
  it.each([
    ['$80', 0x80, 'END'],
    ['$99', 0x99, 'PRINT'],
    ['$A4', 0xa4, 'TO'],
    ['$CB', 0xcb, 'GO'],
  ])('%s expands to its keyword text', (_label, byte, text) => {
    expect(detokenize(bytes(byte))).toBe(text)
  })
})

describe('detokenize pi (Req 4.2)', () => {
  it('renders $FF as pi outside quotes', () => {
    expect(detokenize(bytes(0xff))).toBe(PI_TEXT)
    expect(PI_TEXT).toBe('π')
  })

  it('renders $FF as pi inside quotes', () => {
    expect(detokenize(bytes(0x22, 0xff, 0x22))).toBe(`"${PI_TEXT}"`)
  })
})

describe('detokenize ASCII bytes (Req 4.3)', () => {
  it.each([
    ['$41', 0x41, 'A'],
    ['$20', 0x20, ' '],
    ['$22', 0x22, '"'],
    ['$01', 0x01, '\u0001'],
    ['$7F', 0x7f, '\u007f'],
  ])('%s becomes the single character with that code', (_label, byte, text) => {
    expect(detokenize(bytes(byte))).toBe(text)
  })

  it('renders ASCII bytes the same inside quotes', () => {
    expect(detokenize(bytes(0x22, 0x41, 0x20, 0x22))).toBe('"A "')
  })
})

describe('detokenize concatenation (Req 4.4)', () => {
  it('returns an empty string for an empty body', () => {
    expect(detokenize(bytes())).toBe('')
  })

  it('concatenates per-byte texts in order with nothing inserted', () => {
    // FOR I=1 TO 10: keywords are not padded with extra spaces.
    expect(
      detokenize(bytes(0x81, 0x49, 0xb2, 0x31, 0xa4, 0x31, 0x30)),
    ).toBe('FORI=1TO10')
  })

  it('keeps every space byte, including adjacent ones', () => {
    // 10 PRINT"HI":GOTO 10 body, with a double space before GOTO.
    expect(
      detokenize(
        bytes(0x99, 0x22, 0x48, 0x49, 0x22, 0x3a, 0x20, 0x20, 0x89, 0x20, 0x31, 0x30),
      ),
    ).toBe('PRINT"HI":  GOTO 10')
  })
})

describe('detokenize quoted state (Req 4.5)', () => {
  it('toggles quoted state on each $22', () => {
    expect(detokenize(bytes(0x22, 0x99, 0xcb, 0x22, 0x99))).toBe(
      '"{$99}{$CB}"PRINT',
    )
  })

  it('stays quoted to the end after an odd number of quotes', () => {
    expect(detokenize(bytes(0x22, 0x41, 0xa4))).toBe('"A{$A4}')
    expect(detokenize(bytes(0x22, 0x22, 0x22, 0x99))).toBe('"""{$99}')
  })
})

describe('detokenize placeholders (Req 4.6)', () => {
  it('renders $CC-$FE outside quotes as placeholders', () => {
    expect(detokenize(bytes(0xcc))).toBe('{$CC}')
    expect(detokenize(bytes(0xfe))).toBe('{$FE}')
  })

  it('renders $80-$FE inside quotes as placeholders', () => {
    expect(detokenize(bytes(0x22, 0x99, 0x22))).toBe('"{$99}"')
    expect(detokenize(bytes(0x22, 0x80, 0xcc, 0xfe, 0x22))).toBe(
      '"{$80}{$CC}{$FE}"',
    )
  })

  it('continues with the next byte after a placeholder', () => {
    expect(
      detokenize(bytes(0xcc, 0xfe, 0xff, 0x22, 0xff, 0x22, 0x41)),
    ).toBe(`{$CC}{$FE}${PI_TEXT}"${PI_TEXT}"A`)
  })
})

describe('detokenize stops at $00 (Req 4.7)', () => {
  it('returns only the text before the first $00', () => {
    expect(detokenize(bytes(0x41, 0x00, 0x42))).toBe('A')
    expect(detokenize(bytes(0x99, 0x00, 0x99, 0x00))).toBe('PRINT')
  })

  it('returns an empty string when the body starts with $00', () => {
    expect(detokenize(bytes(0x00, 0x99))).toBe('')
  })

  it('stops at $00 inside quotes', () => {
    expect(detokenize(bytes(0x22, 0x41, 0x00, 0x42, 0x22))).toBe('"A')
  })
})

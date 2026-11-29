/**
 * Example tests for the tokenizer crunch behaviour (Req 3.1–3.8, 5.4–5.6).
 * Charset rejection lives in `tokenize.charset.test.ts` and the internal
 * offset/state map in `tokenize.map.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { crunch, type EscapeHandler } from '../src/tokenize'
import { TOKEN_TABLE } from '../src/tokens'

/** Crunch `text` and return its bytes as a plain array for readable diffs. */
function bytesOf(text: string): number[] {
  return Array.from(crunch(text))
}

const LETTERS = Array.from({ length: 26 }, (_, k) =>
  String.fromCharCode(0x41 + k),
)

describe('crunch ROM examples (Req 2.3, 3.1-3.7)', () => {
  it.each([
    // 3.1: first full match in ascending byte order.
    ['INPUT#1', [0x84, 0x31]],
    ['INPUT A', [0x85, 0x20, 0x41]],
    ['GOTO10', [0x89, 0x31, 0x30]],
    // 3.6: spaces are kept and no keyword spans one.
    ['GO TO', [0xcb, 0x20, 0xa4]],
    // 3.5: a keyword inside a longer identifier still crunches.
    ['FORT=', [0x81, 0x54, 0xb2]],
    // 3.7: operators are keywords; other characters are ASCII.
    ['A=B+1', [0x41, 0xb2, 0x42, 0xaa, 0x31]],
    // 3.2: Quoted_Text is verbatim, quotes included.
    ['"FOR"', [0x22, 0x46, 0x4f, 0x52, 0x22]],
    // 3.3: DATA_Tail is verbatim up to the colon, then matching resumes.
    [
      'DATA PRINT:PRINT',
      [0x83, 0x20, 0x50, 0x52, 0x49, 0x4e, 0x54, 0x3a, 0x99],
    ],
    // 3.4: REM_Tail is verbatim to end of line, quotes and colons included.
    [
      'REM "A":PRINT',
      [0x8f, 0x20, 0x22, 0x41, 0x22, 0x3a, 0x50, 0x52, 0x49, 0x4e, 0x54],
    ],
  ])('crunches %s to the ROM bytes', (text, expected) => {
    expect(bytesOf(text)).toEqual(expected)
  })

  it('crunches the empty line to no bytes', () => {
    expect(bytesOf('')).toEqual([])
  })

  it('runs an unclosed quote to end of line', () => {
    expect(bytesOf('"FOR')).toEqual([0x22, 0x46, 0x4f, 0x52])
  })

  it('resumes keyword matching after a closing quote', () => {
    expect(bytesOf('"A"TO')).toEqual([0x22, 0x41, 0x22, 0xa4])
  })

  it('does not end a DATA tail at a colon inside a nested quote', () => {
    // DATA"A:B":? -> the quoted colon is data; the bare colon ends the tail.
    expect(bytesOf('DATA"A:B":?')).toEqual([
      0x83, 0x22, 0x41, 0x3a, 0x42, 0x22, 0x3a, 0x99,
    ])
  })

  it('copies a DATA tail to end of line when no colon follows', () => {
    expect(bytesOf('DATA TO,"X')).toEqual([
      0x83, 0x20, 0x54, 0x4f, 0x2c, 0x22, 0x58,
    ])
  })

  it('emits every space as $20 without collapsing', () => {
    expect(bytesOf('  A  ')).toEqual([0x20, 0x20, 0x41, 0x20, 0x20])
  })
})

describe('keyword followed by a letter (Req 3.5)', () => {
  it('has 76 keyword entries', () => {
    expect(TOKEN_TABLE).toHaveLength(76)
  })

  // For every keyword K and letter L, no keyword with a smaller byte is a
  // prefix of K+L: none is a prefix of K alone (each keyword crunches to its
  // own byte, Req 2.5), and no keyword equals K+L (the only one-character
  // extensions in the table, INPUT# and PRINT#, add `#`, not a letter). Under
  // first-match semantics K therefore wins, and the trailing letter, which is
  // not a keyword on its own, is emitted as ASCII. This holds in normal state
  // and in DATA and REM tails alike.
  it.each(TOKEN_TABLE.map(entry => [entry.text, entry.byte] as const))(
    '%s followed by any letter crunches to the keyword byte then the letter',
    (text, byte) => {
      for (const letter of LETTERS) {
        expect(bytesOf(text + letter), `${text}${letter}`).toEqual([
          byte,
          letter.charCodeAt(0),
        ])
      }
    },
  )
})

describe('? and abbreviations (Req 3.8, 5.4, 5.5)', () => {
  it('crunches ?"HI" to the same bytes as PRINT"HI"', () => {
    expect(bytesOf('?"HI"')).toEqual(bytesOf('PRINT"HI"'))
    expect(bytesOf('?"HI"')).toEqual([0x99, 0x22, 0x48, 0x49, 0x22])
  })

  it.each([
    ['"?"', [0x22, 0x3f, 0x22]],
    ['REM ?', [0x8f, 0x20, 0x3f]],
    ['DATA ?', [0x83, 0x20, 0x3f]],
  ])('keeps ? as $3F in %s', (text, expected) => {
    expect(bytesOf(text)).toEqual(expected)
  })

  it('expands no abbreviation other than ?', () => {
    // Shifted-letter abbreviations need PETSCII; partial spellings stay plain
    // characters (GOT is GO then T).
    expect(bytesOf('PR')).toEqual([0x50, 0x52])
    expect(bytesOf('GOT')).toEqual([0xcb, 0x54])
    expect(bytesOf('PRIN')).toEqual([0x50, 0x52, 0x49, 0x4e])
  })
})

describe('escapeHandler does not affect MVP_Charset input (Req 5.6)', () => {
  const inputs = [
    '',
    'INPUT#1',
    'GO TO',
    'A=B+1',
    '"FOR"',
    'DATA PRINT:PRINT',
    'REM "A":PRINT',
    '?"HI"',
    '10 FORI=1TO10:PRINT"HELLO";I:NEXTI:DATA1,"2:3",4:REM DONE?:GOTO10',
    // All 64 MVP_Charset characters, `$20`-`$5F`.
    Array.from({ length: 64 }, (_, k) => String.fromCharCode(0x20 + k)).join(
      '',
    ),
  ]

  it.each(inputs)(
    '%j crunches the same with a handler, which is never called',
    text => {
      const calls: number[] = []
      const escapeHandler: EscapeHandler = (_text, index) => {
        calls.push(index)
        return { bytes: [0x00], next: index + 1 }
      }
      expect(crunch(text, { escapeHandler })).toEqual(crunch(text))
      expect(calls).toEqual([])
    },
  )
})

describe('crunch performance smoke check', () => {
  it('crunches 10,000 80-character lines in well under a second', () => {
    const line =
      '10 FORI=1TO10:PRINT"HELLO WORLD";I:NEXTI:DATA1,2,3:REM DONE?:GOTO10    AB'.padEnd(
        80,
        'X',
      )
    expect(line).toHaveLength(80)
    const start = performance.now()
    for (let k = 0; k < 10_000; k++) {
      crunch(line)
    }
    expect(performance.now() - start).toBeLessThan(500)
  })
})

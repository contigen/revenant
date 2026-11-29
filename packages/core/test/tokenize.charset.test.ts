import { describe, expect, it } from 'vitest'
import {
  CharsetError,
  crunch,
  MVP_CHARSET_MAX,
  MVP_CHARSET_MIN,
  type EscapeHandler,
} from '../src/tokenize'

/** Run crunch and return the CharsetError it throws, failing if it does not. */
function charsetErrorOf(text: string): CharsetError {
  try {
    crunch(text)
  } catch (error) {
    expect(error).toBeInstanceOf(CharsetError)
    return error as CharsetError
  }
  throw new Error(
    `expected crunch(${JSON.stringify(text)}) to throw CharsetError`,
  )
}

describe('charset gate (Req 5.1-5.3)', () => {
  it('defines MVP_Charset as $20-$5F', () => {
    expect(MVP_CHARSET_MIN).toBe(0x20)
    expect(MVP_CHARSET_MAX).toBe(0x5f)
  })

  it('accepts every MVP_Charset character, alone and all together', () => {
    let all = ''
    for (let cp = MVP_CHARSET_MIN; cp <= MVP_CHARSET_MAX; cp++) {
      const ch = String.fromCharCode(cp)
      expect(() => crunch(ch)).not.toThrow()
      all += ch
    }
    expect(all).toHaveLength(64)
    expect(() => crunch(all)).not.toThrow()
  })

  it('accepts the empty line', () => {
    expect(crunch('')).toEqual(new Uint8Array())
  })

  it.each([
    ['lowercase letter', '10 PRINT a', 9, 0x61],
    ['open brace', 'PRINT"{CLR}"', 6, 0x7b],
    ['tab', 'A=1\tB=2', 3, 0x09],
    ['CR', 'PRINT\r', 5, 0x0d],
    ['LF', '\nPRINT', 0, 0x0a],
    ['NUL', 'A\u0000', 1, 0x00],
    ['pi', 'X=\u03C0', 2, 0x3c0],
    ['DEL', 'AB\u007F', 2, 0x7f],
    ['backtick', '`', 0, 0x60],
  ])(
    'rejects %s with its offset and code point',
    (_name, text, offset, codePoint) => {
      const error = charsetErrorOf(text)
      expect(error.offset).toBe(offset)
      expect(error.codePoint).toBe(codePoint)
      expect(error.name).toBe('CharsetError')
    },
  )

  it('reports an emoji by its full code point at the UTF-16 index of its high surrogate', () => {
    const error = charsetErrorOf('A\u00E9\u{1F600}') // é then 😀
    expect(error.offset).toBe(1)
    expect(error.codePoint).toBe(0xe9)

    const emoji = charsetErrorOf('PRINT"\u{1F600}"')
    expect(emoji.offset).toBe(6)
    expect(emoji.codePoint).toBe(0x1f600)
  })

  it('reports only the first offender when several are present', () => {
    const error = charsetErrorOf('AB{c}~')
    expect(error.offset).toBe(2)
    expect(error.codePoint).toBe(0x7b)
  })
})

describe('escapeHandler extension point (Req 5.6)', () => {
  // Example future notation: {CLR} -> $93.
  const clrHandler: EscapeHandler = (text, index) =>
    text.startsWith('{CLR}', index) ? { bytes: [0x93], next: index + 5 } : null

  it('lets a handler consume an escape sequence starting outside MVP_Charset', () => {
    expect(
      Array.from(crunch('A{CLR}B', { escapeHandler: clrHandler })),
    ).toEqual([0x41, 0x93, 0x42])
  })

  it('still throws CharsetError when the handler declines', () => {
    expect(() => crunch('A{HOME}', { escapeHandler: clrHandler })).toThrow(
      CharsetError,
    )
    expect(() => crunch('a', { escapeHandler: clrHandler })).toThrow(
      CharsetError,
    )
  })

  it('never calls the handler for MVP_Charset input', () => {
    const calls: number[] = []
    const spy: EscapeHandler = (_text, index) => {
      calls.push(index)
      return null
    }
    const text = '10 PRINT"HELLO":GOTO 10'
    expect(crunch(text, { escapeHandler: spy })).toEqual(crunch(text))
    expect(calls).toEqual([])
  })

  it('rejects a handler result that does not advance', () => {
    const stuck: EscapeHandler = (_text, index) => ({ bytes: [], next: index })
    expect(() => crunch('{', { escapeHandler: stuck })).toThrow(RangeError)
  })
})

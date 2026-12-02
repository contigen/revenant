/**
 * Example tests for the page layout (Req 6.2, 6.3, 6.6, 6.7, 6.8, 6.9).
 */
import { describe, expect, it } from 'vitest'
import type { DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import {
  CODE_GAP,
  LayoutSelfCheckError,
  PROGRAM_COLUMN,
  ROWS_PER_PAGE,
  TypesetOptionsError,
  layout,
  pageText,
} from '../src/layout.ts'
import { TYPED_LIMIT, type ProgramLine } from '../src/program.ts'

const plugin = computeC64Proofreader2
const CODE_LENGTH = plugin.checksum(0, '').length
const WIDTH = PROGRAM_COLUMN + CODE_GAP + CODE_LENGTH

/** `n` short lines numbered 10, 20, 30, … */
function program(n: number): ProgramLine[] {
  return Array.from({ length: n }, (_, i) => ({
    lineNo: (i + 1) * 10,
    text: 'PRINT',
  }))
}

/** Runs `fn` and returns the TypesetOptionsError it must throw. */
function optionsError(fn: () => unknown): TypesetOptionsError {
  try {
    fn()
  } catch (error) {
    if (error instanceof TypesetOptionsError) return error
    throw error
  }
  throw new Error('expected a TypesetOptionsError')
}

describe('layout: title (Req 6.7)', () => {
  it.each([
    ['empty', ''],
    ['41 characters', 'A'.repeat(41)],
    ['a control character', 'GHOST\tHUNT'],
    ['DEL ($7F)', 'GHOST\x7f'],
    ['a character above $7E', 'GHÖST'],
    ['a leading digit', '1GHOST'],
    ['a leading space', ' GHOST'],
    ['a trailing space', 'GHOST '],
  ])('rejects a title with %s', (_, title) => {
    const error = optionsError(() =>
      layout(program(1), plugin, CODE_LENGTH, title),
    )
    expect(error.kind).toBe('title')
  })

  it('accepts a 40-character title with interior spaces and lowercase', () => {
    const title = `Ghost hunt ${'x'.repeat(29)}`
    expect(title).toHaveLength(40)
    expect(layout(program(1), plugin, CODE_LENGTH, title).title).toBe(title)
  })
})

describe('layout: header fit (Req 6.3, 6.8)', () => {
  /** The plugin under a different id. */
  function withId(id: string): DialectPlugin {
    return { ...plugin, id }
  }

  it('puts the title on the left and the label at the right edge', () => {
    const [page] = pageText(layout(program(1), plugin, CODE_LENGTH, 'GHOST'))
    const header = page?.[0] ?? ''
    expect(header).toHaveLength(WIDTH)
    expect(header.startsWith('GHOST ')).toBe(true)
    expect(header.endsWith(`  CODES: ${plugin.id}`)).toBe(true)
  })

  it('accepts a header that fills the width exactly with a two-space gap', () => {
    // 40 + 2 + "CODES: ".length (7) + id = WIDTH
    const id = 'd'.repeat(WIDTH - 40 - 2 - 7)
    const title = 'T'.repeat(40)
    const [page] = pageText(layout(program(1), withId(id), CODE_LENGTH, title))
    expect(page?.[0]).toBe(`${title}  CODES: ${id}`)
  })

  it('rejects a dialect id one column too wide', () => {
    const id = 'd'.repeat(WIDTH - 40 - 2 - 7 + 1)
    const error = optionsError(() =>
      layout(program(1), withId(id), CODE_LENGTH, 'T'.repeat(40)),
    )
    expect(error.kind).toBe('dialect-id')
  })

  it('rejects a dialect id wider than the page even with a 1-character title', () => {
    const error = optionsError(() =>
      layout(program(1), withId('x'.repeat(WIDTH)), CODE_LENGTH, 'T'),
    )
    expect(error.kind).toBe('dialect-id')
  })

  it('checks the title before the header fit', () => {
    const error = optionsError(() =>
      layout(program(1), withId('x'.repeat(WIDTH)), CODE_LENGTH, ''),
    )
    expect(error.kind).toBe('title')
  })
})

describe('layout: rows (Req 6.1, 6.4, 6.6)', () => {
  it('gives each Row the dialect checksum, in program order', () => {
    const lines = program(3)
    const rows = layout(lines, plugin, CODE_LENGTH, 'GHOST').pages.flatMap(
      p => p.rows,
    )
    expect(rows).toEqual(
      lines.map(l => ({ ...l, code: plugin.checksum(l.lineNo, l.text) })),
    )
  })

  it('separates a full-width Typed_Line from its code by exactly six spaces', () => {
    const text = `PRINT"${'A'.repeat(TYPED_LIMIT - 3 - 7)}"`
    const line: ProgramLine = { lineNo: 10, text }
    const typed = `10 ${text}`
    expect(typed).toHaveLength(PROGRAM_COLUMN)

    const [page] = pageText(layout([line], plugin, CODE_LENGTH, 'GHOST'))
    const row = page?.[1] ?? ''
    expect(row).toHaveLength(WIDTH)
    expect(row.slice(0, PROGRAM_COLUMN)).toBe(typed)
    expect(row.slice(PROGRAM_COLUMN, PROGRAM_COLUMN + CODE_GAP)).toBe('      ')
    expect(row.slice(PROGRAM_COLUMN + CODE_GAP)).toBe(
      plugin.checksum(10, text),
    )
  })

  it('pads a short Typed_Line with blanks only, up to the code', () => {
    const [page] = pageText(layout(program(1), plugin, CODE_LENGTH, 'GHOST'))
    const row = page?.[1] ?? ''
    expect(row).toHaveLength(WIDTH)
    expect(row.slice(0, 8)).toBe('10 PRINT')
    expect(row.slice(8, PROGRAM_COLUMN + CODE_GAP)).toMatch(/^ +$/)
  })
})

describe('layout: pagination and page numbers (Req 6.2, 6.3)', () => {
  it.each([
    [40, [40]],
    [41, [40, 1]],
    [80, [40, 40]],
    [81, [40, 40, 1]],
  ])('lays out %i lines as pages of %j rows', (n, sizes) => {
    const result = layout(program(n), plugin, CODE_LENGTH, 'GHOST')
    expect(result.pages.map(p => p.rows.length)).toEqual(sizes)
    expect(result.pages.map(p => p.footer)).toEqual(
      sizes.map((_, i) => `PAGE ${i + 1} OF ${sizes.length}`),
    )
    expect(result.pages.flatMap(p => p.rows.map(r => r.lineNo))).toEqual(
      program(n).map(l => l.lineNo),
    )
  })

  it('starts page 2 with the 41st line', () => {
    const result = layout(program(41), plugin, CODE_LENGTH, 'GHOST')
    expect(result.pages[1]?.rows[0]?.lineNo).toBe(410)
    expect(ROWS_PER_PAGE).toBe(40)
  })

  it('builds each page as header, rows, footer', () => {
    const result = layout(program(41), plugin, CODE_LENGTH, 'GHOST')
    const text = pageText(result)
    expect(text.map(p => p.length)).toEqual([42, 3])
    expect(text[1]?.[0]).toBe(result.pages[1]?.header)
    expect(text[1]?.[2]).toBe('PAGE 2 OF 2')
    expect(result).toMatchObject({
      title: 'GHOST',
      dialectId: plugin.id,
      codeLength: CODE_LENGTH,
    })
  })
})

describe('layout: self-check (Req 6.9)', () => {
  it('throws when a code is outside the dialect alphabet', () => {
    const bad: DialectPlugin = { ...plugin, checksum: () => 'zz' }
    expect(() => layout(program(2), bad, CODE_LENGTH, 'GHOST')).toThrow(
      LayoutSelfCheckError,
    )
  })

  it('throws when a code has the wrong length', () => {
    const bad: DialectPlugin = { ...plugin, checksum: () => 'ABC' }
    expect(() => layout(program(2), bad, CODE_LENGTH, 'GHOST')).toThrow(
      LayoutSelfCheckError,
    )
  })
})

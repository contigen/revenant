/**
 * Example tests for `boot.ts` (tasks.md 7.4; Req 11.1–11.8).
 */
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { parseBootFailure, reopenFromBootFailure } from '../src/boot.ts'
import { repairPage } from '../src/repair.ts'

/** `<lineNo> <text> <checksum>`: a line that reads back as printed. */
const truthful = (lineNo: number, text: string): string =>
  `${lineNo} ${text} ${dialect.checksum(lineNo, text)}`

describe('parseBootFailure (Req 11.1, 11.2)', () => {
  it('reads the C64 form with two spaces before ERROR', () => {
    expect(parseBootFailure('?SYNTAX  ERROR IN 120')).toEqual({
      message: 'SYNTAX',
      lineNo: 120,
    })
  })

  it('collapses internal spaces in the name', () => {
    const screen = ['RUN', '', '?OUT OF   DATA  ERROR IN 10', 'READY.'].join('\n')
    expect(parseBootFailure(screen)).toEqual({ message: 'OUT OF DATA', lineNo: 10 })
  })

  it("keeps the apostrophe in UNDEF'D STATEMENT", () => {
    expect(parseBootFailure("?UNDEF'D STATEMENT  ERROR IN 50\nREADY.")).toEqual({
      message: "UNDEF'D STATEMENT",
      lineNo: 50,
    })
  })

  it('returns the last error on a multi-error screen', () => {
    const screen = [
      '?SYNTAX  ERROR IN 20',
      'READY.',
      'RUN',
      '?ILLEGAL QUANTITY  ERROR IN 40',
      'READY.',
    ].join('\n')
    expect(parseBootFailure(screen)).toEqual({ message: 'ILLEGAL QUANTITY', lineNo: 40 })
  })

  it('returns null without an error that names a line', () => {
    expect(parseBootFailure('')).toBeNull()
    expect(parseBootFailure('READY.\nRUN\nHELLO\nREADY.')).toBeNull()
    // A direct-mode error has no line number.
    expect(parseBootFailure('?SYNTAX  ERROR\nREADY.')).toBeNull()
  })
})

describe('reopenFromBootFailure (Req 11.3–11.8)', () => {
  // Indices 2–4 are DATA lines; index 3 was repaired with one edit (B → 8).
  const page = repairPage(
    [
      { text: truthful(10, 'READ A,B') },
      { text: truthful(20, 'PRINT A') },
      { text: truthful(30, 'DATA 1,2') },
      { text: `40 DATA 7,B ${dialect.checksum(40, 'DATA 7,8')}` },
      { text: truthful(50, 'DATA 9,6') },
      { text: truthful(60, 'GOTO 10') },
    ],
    dialect,
  )

  it('starts with every line VERIFIED and one edited DATA line', () => {
    expect(page.lines.map(l => l.status)).toEqual(Array(6).fill('VERIFIED'))
    expect(page.lines.map(l => l.chosen?.edits)).toEqual([0, 0, 0, 1, 0, 0])
  })

  it('reopens the named line, demoting and clearing its choice', () => {
    const before = structuredClone(page)
    const { page: next, reopened } = reopenFromBootFailure(
      page,
      { message: 'SYNTAX', lineNo: 20 },
      dialect,
    )
    expect(reopened).toEqual([1])
    const line = next.lines[1]
    expect(line).toMatchObject({
      status: 'UNRESOLVED',
      resolution: 'none',
      reopened: true,
      unresolvedReason: 'reopened',
    })
    expect(line?.chosen).toBeUndefined()
    expect(line?.candidates[0]).toMatchObject({ text: 'PRINT A', demoted: true })
    expect(next.lines.filter((_, i) => i !== 1).map(l => l.status)).toEqual(
      Array(5).fill('VERIFIED'),
    )
    expect(page).toEqual(before)
  })

  it('adds the neighbouring DATA lines of a DATA line', () => {
    const middle = reopenFromBootFailure(page, { message: 'SYNTAX', lineNo: 40 }, dialect)
    expect(middle.reopened).toEqual([2, 3, 4])
    // Index 1 (PRINT) is not a DATA line, so only index 3 joins.
    const first = reopenFromBootFailure(page, { message: 'SYNTAX', lineNo: 30 }, dialect)
    expect(first.reopened).toEqual([2, 3])
    for (const i of middle.reopened) {
      expect(middle.page.lines[i]?.chosen).toBeUndefined()
      expect(middle.page.lines[i]?.status).not.toBe('VERIFIED')
    }
  })

  it('adds every edited DATA line for OUT OF DATA', () => {
    const { reopened } = reopenFromBootFailure(
      page,
      { message: 'OUT OF DATA', lineNo: 10 },
      dialect,
    )
    expect(reopened).toEqual([0, 3])
  })

  it('returns a deep-equal page and no indices when nothing matches', () => {
    const result = reopenFromBootFailure(page, { message: 'SYNTAX', lineNo: 999 }, dialect)
    expect(result.reopened).toEqual([])
    expect(result.page).toEqual(page)
    expect(result.page).not.toBe(page)
  })
})

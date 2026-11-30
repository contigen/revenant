import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parsePrg } from '@revenant/core'
import { describe, expect, it } from 'vitest'
import {
  MAX_TYPED_LENGTH,
  OracleInputError,
  PROOFREADER_PATH,
  REPO_ROOT,
  loaderImage,
  oracleAvailable,
  oracleUnavailableReason,
  runOracle,
  typedLine,
} from '../src/index'

const kindOf = (fn: () => unknown): string | null => {
  try {
    fn()
    return null
  } catch (error) {
    return error instanceof OracleInputError ? error.kind : 'other'
  }
}

describe('typedLine', () => {
  it('types the line number, one space and the text', () => {
    expect(typedLine({ lineNo: 10, text: 'PRINT "HI"' })).toBe('10 PRINT "HI"')
    expect(typedLine({ lineNo: 0, text: '' })).toBe('0')
    expect(typedLine({ lineNo: 63999, text: ' ?  "A B"' })).toBe(
      '63999  ?  "A B"',
    )
  })

  it('rejects line numbers outside 0-63999', () => {
    for (const lineNo of [-1, 64000, 1.5, Number.NaN])
      expect(kindOf(() => typedLine({ lineNo, text: 'REM' }))).toBe(
        'line-number-range',
      )
  })

  it('rejects characters outside MVP_Charset', () => {
    for (const text of ['print', 'REM `', 'REM\t', 'REM £'])
      expect(kindOf(() => typedLine({ lineNo: 1, text }))).toBe('charset')
  })

  it('rejects text that BASIC would read as more of the line number', () => {
    expect(kindOf(() => typedLine({ lineNo: 10, text: '5 REM' }))).toBe(
      'leading-digit',
    )
    expect(kindOf(() => typedLine({ lineNo: 10, text: '  7' }))).toBe(
      'leading-digit',
    )
    expect(kindOf(() => typedLine({ lineNo: 10, text: 'A=5' }))).toBeNull()
  })

  it('rejects trailing spaces, which the screen editor drops', () => {
    expect(kindOf(() => typedLine({ lineNo: 10, text: 'PRINT "A ' }))).toBe(
      'trailing-space',
    )
  })

  it('accepts a 79-character typed line and rejects 80', () => {
    const fits = { lineNo: 10, text: 'REM ' + 'X'.repeat(MAX_TYPED_LENGTH - 7) }
    expect(typedLine(fits)).toHaveLength(79)
    expect(kindOf(() => typedLine({ lineNo: 10, text: `${fits.text}X` }))).toBe(
      'too-long',
    )
  })
})

describe('loaderImage', () => {
  it('tokenizes a numbered listing into a PRG at $0801', () => {
    const image = loaderImage('10 PRINT "HI"\n\n20 END\r\n')
    const parsed = parsePrg(image)
    expect(parsed.lines.map(l => l.lineNo)).toEqual([10, 20])
    expect(Array.from(parsed.lines[1]?.body ?? [])).toEqual([0x80])
  })

  it('throws on a line without a line number', () => {
    expect(() => loaderImage('PRINT 1')).toThrow(/line number/)
  })
})

describe('oracle paths and availability', () => {
  it('resolves local/ against the repository root, not the cwd', () => {
    expect(existsSync(join(REPO_ROOT, 'pnpm-workspace.yaml'))).toBe(true)
    expect(PROOFREADER_PATH).toBe(join(REPO_ROOT, 'local', 'proofreader.bas'))
  })

  it('is unavailable when the loader file is absent', () => {
    const missing = join(REPO_ROOT, 'local', 'no-such-loader.bas')
    expect(oracleAvailable(missing)).toBe(false)
    expect(oracleUnavailableReason(missing)).toMatch(/absent|x64sc/)
  })

  it('throws after maxRestarts failed sessions instead of hanging', async () => {
    await expect(
      runOracle([{ lineNo: 1, text: 'REM' }], { x64scPath: null }),
    ).rejects.toThrow(/oracle failed 3 times in a row at line 0/)
  })

  it('validates every line before starting an emulator', async () => {
    await expect(
      runOracle(
        [
          { lineNo: 1, text: 'REM' },
          { lineNo: 2, text: 'rem' },
        ],
        {
          x64scPath: '/nonexistent/x64sc',
        },
      ),
    ).rejects.toBeInstanceOf(OracleInputError)
  })
})

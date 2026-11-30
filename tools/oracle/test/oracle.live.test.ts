// Live check of the Oracle_Harness against the private Proofreader
// (checksum-engine Requirements 8.2-8.5). Skips cleanly when x64sc or
// local/proofreader.bas is absent (Req 8.6). Every typed line is our own
// generated text; no Proofreader content appears here.
import { describe, expect, it } from 'vitest'
import {
  type OracleLine,
  oracleAvailable,
  oracleUnavailableReason,
  runOracle,
  typedLine,
} from '../src/index'

/** Fixed-seed generator so a rerun types the same lines. */
function generatedLines(count: number, seed: number): OracleLine[] {
  let state = seed >>> 0
  const next = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % n
  }
  const pick = <T>(xs: readonly T[]): T => xs[next(xs.length)] as T
  const parts = [
    'PRINT "A B"',
    'PRINT"  X  "',
    '? "HI THERE"',
    'IF A=1 THEN 20',
    'IF  A = 1  THEN  20',
    'FOR I=1 TO 10',
    'NEXT I',
    'GOTO 100',
    'POKE 53280,0',
    'A$="Q R S"',
    'X=X+1',
    'X = X + 1',
    'REM WAKE THE DEAD',
    'DATA 1,2,3',
    'PRINT 3*4;"=";12',
    'Z=PEEK(197)',
    'B%=B%-7',
    'PRINT CHR$(65);" ";STR$(9)',
  ]
  const lines: OracleLine[] = []
  while (lines.length < count) {
    const lineNo = pick([0, 1, 9, 10, 99, 255, 256, 1000, 63999, next(64000)])
    const text = Array.from({ length: 1 + next(3) }, () => pick(parts)).join(
      pick([':', ' : ', ': ']),
    )
    const line = { lineNo, text }
    try {
      typedLine(line)
      lines.push(line)
    } catch {
      // Too long for one logical line; draw again.
    }
  }
  return lines
}

const reason = oracleUnavailableReason()

describe.skipIf(!oracleAvailable())(
  `runOracle live${reason === null ? '' : ` (skipped: ${reason})`}`,
  () => {
    it(
      'returns a two-letter code per line, deterministically, in one session',
      { timeout: 120_000 },
      async () => {
        const generated = generatedLines(50, 0x5eed)
        const extra: OracleLine[] = [
          { lineNo: 10, text: 'PRINT"HI"' },
          { lineNo: 10, text: '?"HI"' },
          { lineNo: 30, text: '' },
        ]
        // Repeat the first generated lines at the end: same line, later in
        // the session, after other lines and a NEW-free stretch.
        const repeats = generated.slice(0, 3)
        const lines = [...generated, ...extra, ...repeats]
        const t0 = Date.now()
        const results = await runOracle(lines)
        const ms = Date.now() - t0
        // A one-line run measures the fixed cost of a session (boot,
        // install, RUN) so the per-line cost can be separated from it.
        const t1 = Date.now()
        await runOracle([{ lineNo: 1, text: 'REM' }])
        const oneMs = Date.now() - t1
        console.log(
          `runOracle: ${lines.length} lines in ${ms} ms; 1 line in ${oneMs} ms; ` +
            `about ${((ms - oneMs) / (lines.length - 1)).toFixed(1)} ms per extra line`,
        )
        for (const r of results.slice(generated.length))
          console.log(`  ${r.lineNo} ${JSON.stringify(r.text)} -> ${r.code}`)
        expect(results).toHaveLength(lines.length)
        results.forEach((r, i) => {
          expect(r.lineNo).toBe(lines[i]?.lineNo)
          expect(r.text).toBe(lines[i]?.text)
          expect(r.code).toMatch(/^[A-Z]{2}$/)
        })
        const at = (i: number) => results[i]?.code
        for (let i = 0; i < repeats.length; i++)
          expect(at(generated.length + extra.length + i)).toBe(at(i))
        expect(at(generated.length)).not.toBe(at(generated.length + 1))
      },
    )
  },
)

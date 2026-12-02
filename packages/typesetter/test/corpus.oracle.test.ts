/**
 * Oracle corpus test (Req 13.4, 13.5, 13.6). Every line of the committed
 * `corpus/truth.json` is typed into the genuine Proofreader through the
 * Oracle_Harness in one `runOracle` call, and each Oracle_Code must equal
 * the truth `code`. All mismatches are reported with line number, text,
 * expected (truth) and actual (oracle) code.
 *
 * When `x64sc` is not on PATH or the private `local/proofreader.bas` is
 * absent, the suite is skipped and the reason is in its title (Req 13.5).
 * The lines come from the repository's own corpus file; no program,
 * Proofreader or magazine text appears here (legal rules 1-4).
 */
import { readFileSync } from 'node:fs'
import {
  oracleAvailable,
  oracleUnavailableReason,
  runOracle,
} from '@revenant/oracle'
import { describe, expect, it } from 'vitest'

interface TruthLine {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

const TRUTH = new URL('../../../corpus/truth.json', import.meta.url)

/**
 * One session for every truth line: the harness's hard limit (20 s plus
 * 0.5 s per line) with room for its two restarts after a failure.
 */
function timeoutMs(lines: number): number {
  return 3 * (20_000 + 500 * lines)
}

const truth: readonly TruthLine[] = (
  JSON.parse(readFileSync(TRUTH, 'utf8')) as { lines: TruthLine[] }
).lines

const reason = oracleUnavailableReason()
const title = `oracle corpus: truth codes equal the Proofreader's${
  reason === null ? '' : ` (skipped: ${reason})`
}`

describe.skipIf(!oracleAvailable())(title, () => {
  it(
    `every line of corpus/truth.json gets its truth code from the oracle`,
    { timeout: timeoutMs(truth.length) },
    async () => {
      expect(truth.length).toBeGreaterThan(0)
      const lines = truth.map(({ lineNo, text }) => ({ lineNo, text }))
      const t0 = Date.now()
      const results = await runOracle(lines, { linesPerSession: lines.length })
      const ms = Date.now() - t0
      expect(results).toHaveLength(truth.length)
      const mismatches = results.flatMap((r, i) => {
        const t = truth[i]!
        expect(r.lineNo).toBe(t.lineNo)
        expect(r.text).toBe(t.text)
        return r.code === t.code
          ? []
          : [{ lineNo: t.lineNo, text: t.text, expected: t.code, actual: r.code }]
      })
      console.log(
        `oracle corpus: ${results.length - mismatches.length} of ` +
          `${results.length} lines agree with the oracle (${ms} ms)`,
      )
      const report = [
        `${mismatches.length} of ${results.length} lines disagree:`,
        ...mismatches.map(
          m =>
            `  lineNo ${m.lineNo}  text ${JSON.stringify(m.text)}  ` +
            `expected ${m.expected} (truth)  actual ${m.actual} (oracle)`,
        ),
      ].join('\n')
      expect(mismatches, report).toEqual([])
    },
  )
})

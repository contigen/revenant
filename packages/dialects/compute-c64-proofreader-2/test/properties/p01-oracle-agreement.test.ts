// Feature: checksum-engine, Property 1: Oracle agreement. For all generated
// lines (`lineNo`, MVP_Charset `text`), when the Oracle_Harness is available,
// `checksum(lineNo, text)` equals the Oracle_Code the genuine Proofreader
// shows for the same typed line. All generated lines are batched into one
// emulator session, and the case count is sized to fit that session's time
// budget. When the oracle is unavailable the property is skipped, not failed.
//
// **Validates: Requirements 9.1, 9.2, 3.1, 3.2, 3.3, 3.6, 3.7, 3.8, 3.9**
// - 9.1: generated lines, line numbers 0-63999, one batched session.
// - 9.2: `describe.skipIf(!oracleAvailable())`, reason in the title.
// - 3.1, 3.7: keywords and `?` are typed as source text, so the oracle sees
//   them before tokenization; `?` and `PRINT` both occur.
// - 3.2, 3.3, 3.6, 3.8, 3.9: seed, position weighting, 16-bit wraparound
//   (long lines and high line numbers), XOR fold and letters are checked
//   against the oracle rather than asserted from a guess.
//
// Every typed line is generated here; no Proofreader or magazine text
// appears in this file (legal rules 1-4).
//
// Generation uses `fc.sample` with a fixed seed rather than `fc.assert`: one
// emulator session must type every case, and fast-check shrinking would boot
// a new session per shrink step. On a mismatch the test reports the first
// mismatching line (line number, text, oracle code, checksum code), the
// mismatch count and the seed, which reproduces the whole batch. Set
// REVENANT_ORACLE_SEED to an integer to type a different batch.
import { TOKEN_TABLE } from '@revenant/core'
import {
  type OracleLine,
  MAX_TYPED_LENGTH,
  oracleAvailable,
  oracleUnavailableReason,
  runOracle,
  typedLine,
} from '@revenant/oracle'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { checksum } from '../../checksum'

/**
 * Generated cases per run. The harness's measured cost
 * (tools/oracle/test/oracle.live.test.ts) is about 2.8 s to boot and install
 * the Proofreader plus about 55 ms per line, which predicts about 20 s for
 * 300 lines. Runs of this test (seeds 56909, 1, 20261203, 987654321, via
 * `REVENANT_ORACLE_SEED=<n> pnpm exec vitest run <this file>`) took 26.6 s to
 * 29.1 s for the one 300-line session.
 */
const CASES = 300

/** Default seed; override with REVENANT_ORACLE_SEED for a different batch. */
const DEFAULT_SEED = 0x0de4d

/**
 * Test timeout: one session (20 s plus 0.5 s per line, the harness's own hard
 * limit) with room for the harness's two restarts after a failure.
 */
const TIMEOUT_MS = 3 * (20_000 + 500 * CASES)

function seedFromEnv(): number {
  const raw = process.env.REVENANT_ORACLE_SEED
  if (raw === undefined || raw === '') return DEFAULT_SEED
  const seed = Number(raw)
  if (!Number.isSafeInteger(seed))
    throw new Error(`REVENANT_ORACLE_SEED must be an integer, got ${raw}`)
  return seed
}

const inCharset = (s: string): boolean =>
  [...s].every(c => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) <= 0x5f)

/** One MVP_Charset character, `$20`-`$5F`. */
const mvpChar = fc
  .integer({ min: 0x20, max: 0x5f })
  .map(cp => String.fromCharCode(cp))

/** One MVP_Charset character other than `"`, without filtering. */
const mvpCharNoQuote = fc
  .integer({ min: 0x20, max: 0x5e })
  .map(cp => String.fromCharCode(cp >= 0x22 ? cp + 1 : cp))

/** Every Token_Table spelling that is typable in MVP_Charset (drops `PI`'s π). */
const keyword = fc.constantFrom(
  ...TOKEN_TABLE.map(e => e.text).filter(inCharset),
)

const spaces = fc.integer({ min: 1, max: 4 }).map(n => ' '.repeat(n))

const digits = fc.integer({ min: 0, max: 99_999 }).map(String)

const punctuation = fc.constantFrom(...":;,.()+-*/^=<>$%#&!'[]@\\_".split(''))

/** Quote payload biased toward spaces, which count inside quotes. */
const quotePayload = (maxLength: number) =>
  fc
    .array(
      fc.oneof(
        { arbitrary: mvpCharNoQuote, weight: 3 },
        { arbitrary: spaces, weight: 1 },
      ),
      { maxLength },
    )
    .map(parts => parts.join(''))

const segment = fc.oneof(
  { arbitrary: keyword, weight: 5 },
  { arbitrary: mvpChar, weight: 4 },
  { arbitrary: spaces, weight: 3 },
  { arbitrary: fc.constant('?'), weight: 2 },
  { arbitrary: digits, weight: 2 },
  { arbitrary: punctuation, weight: 2 },
  { arbitrary: quotePayload(10).map(p => `"${p}"`), weight: 2 },
)

/** Optional last segment: an unclosed quote, a REM tail or a DATA tail. */
const tail = fc.option(
  fc.oneof(
    quotePayload(20).map(p => `"${p}`),
    quotePayload(20).map(p => `REM${p}`),
    quotePayload(20).map(p => `DATA${p}`),
  ),
  { freq: 3 },
)

// `size: 'max'` draws 0-30 segments uniformly; the default size keeps arrays
// short, so lines long enough to wrap and to hit MAX_TYPED_LENGTH were rare.
const statementText = fc
  .tuple(fc.array(segment, { maxLength: 30, size: 'max' }), tail)
  .map(([parts, last]) => parts.join('') + (last ?? ''))

const lineNumber = fc.oneof(
  { arbitrary: fc.integer({ min: 0, max: 63_999 }), weight: 3 },
  { arbitrary: fc.integer({ min: 60_000, max: 63_999 }), weight: 2 },
  { arbitrary: fc.integer({ min: 0, max: 999 }), weight: 1 },
  {
    arbitrary: fc.constantFrom(
      0,
      1,
      9,
      10,
      99,
      100,
      255,
      256,
      999,
      1000,
      9999,
      10_000,
      63_999,
    ),
    weight: 1,
  },
)

/**
 * Brings a generated line inside the oracle's input limits by construction:
 * a letter goes before a leading digit (BASIC would read the digit as part of
 * the line number), the text is cut so `<lineNo> <text>` fits
 * MAX_TYPED_LENGTH, and trailing spaces (which the screen editor drops) are
 * removed. The charset and line-number range already hold.
 */
function fitOracleLimits(lineNo: number, text: string): OracleLine {
  const noLeadingDigit = text.replace(/^( *)(?=[0-9])/, '$1A')
  const room = MAX_TYPED_LENGTH - String(lineNo).length - 1
  return { lineNo, text: noLeadingDigit.slice(0, room).trimEnd() }
}

const oracleLine: fc.Arbitrary<OracleLine> = fc
  .tuple(
    lineNumber,
    fc.oneof(
      { arbitrary: statementText, weight: 24 },
      { arbitrary: fc.constant(''), weight: 1 },
    ),
  )
  .map(([lineNo, text]) => fitOracleLimits(lineNo, text))

/**
 * The 16-bit total before it is kept modulo 65536, for the coverage log only
 * (it shows that wraparound occurred). The assertion compares `checksum` with
 * the oracle and never uses this value.
 */
function unwrappedTotal({ lineNo, text }: OracleLine): number {
  const typed = text === '' ? `${lineNo}` : `${lineNo} ${text}`
  let total = lineNo
  let position = 0
  let inQuotes = false
  for (const c of typed) {
    if (c === '"') inQuotes = !inQuotes
    else if (c === ' ' && !inQuotes) continue
    position++
    total += c.charCodeAt(0) * position
  }
  return total
}

/** How many generated lines exercise each behaviour the property targets. */
function coverage(lines: readonly OracleLine[]): Record<string, number> {
  const count = (p: (l: OracleLine) => boolean) => lines.filter(p).length
  const quotes = (t: string) => t.split('"').length - 1
  return {
    empty: count(l => l.text === ''),
    question: count(l => l.text.includes('?')),
    print: count(l => l.text.includes('PRINT')),
    quoteClosed: count(l => quotes(l.text) >= 2),
    quoteUnclosed: count(l => quotes(l.text) % 2 === 1),
    spaceInQuotes: count(l => /"[^"]* [^"]*"/.test(l.text)),
    spaceOutside: count(l => l.text.replace(/"[^"]*("|$)/g, '').includes(' ')),
    digits: count(l => /[0-9]/.test(l.text)),
    lineNoHigh: count(l => l.lineNo >= 60_000),
    wrapped: count(l => unwrappedTotal(l) > 0xffff),
    maxLength: count(l => typedLine(l).length === MAX_TYPED_LENGTH),
  }
}

const seed = seedFromEnv()
const sample = () => fc.sample(oracleLine, { seed, numRuns: CASES })

// Runs with or without the oracle: the generator must stay inside the
// oracle's input limits, or runOracle would reject the whole batch.
describe('Property 1: generated lines', () => {
  it('stay inside the oracle input limits and cover the targeted behaviours', () => {
    const lines = sample()
    expect(lines).toHaveLength(CASES)
    for (const line of lines) {
      expect(() => typedLine(line), JSON.stringify(line)).not.toThrow()
      expect(checksum(line.lineNo, line.text)).toMatch(/^[A-Z]{2}$/)
    }
    const counts = coverage(lines)
    for (const [behaviour, n] of Object.entries(counts))
      expect(n, `${behaviour} in seed ${seed}`).toBeGreaterThan(0)
  })
})

const reason = oracleUnavailableReason()
const title = `Property 1: oracle agreement${reason === null ? '' : ` (skipped: ${reason})`}`

describe.skipIf(!oracleAvailable())(title, () => {
  it(
    `checksum equals the Proofreader's code for ${CASES} generated lines in one session`,
    { timeout: TIMEOUT_MS },
    async () => {
      const lines = sample()
      const t0 = Date.now()
      const results = await runOracle(lines, { linesPerSession: CASES })
      const ms = Date.now() - t0

      expect(results).toHaveLength(lines.length)
      const mismatches = results.flatMap((r, i) => {
        const line = lines[i]!
        expect(r.lineNo).toBe(line.lineNo)
        expect(r.text).toBe(line.text)
        const actual = checksum(line.lineNo, line.text)
        return actual === r.code ? [] : [{ ...line, expected: r.code, actual }]
      })

      console.log(
        `Property 1: seed ${seed}: ${results.length - mismatches.length} of ` +
          `${results.length} lines agree with the oracle (${ms} ms); coverage ` +
          JSON.stringify(coverage(lines)),
      )

      const first = mismatches[0]
      const report =
        first === undefined
          ? ''
          : [
              `${mismatches.length} of ${results.length} lines disagree (seed ${seed}); first mismatch:`,
              `  lineNo:   ${first.lineNo}`,
              `  text:     ${JSON.stringify(first.text)}`,
              `  expected: ${first.expected} (oracle)`,
              `  actual:   ${first.actual} (checksum)`,
            ].join('\n')
      expect(mismatches.length, report).toBe(0)
    },
  )
})

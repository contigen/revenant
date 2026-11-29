/**
 * Shared fast-check arbitraries for the core property tests
 * (design.md "Shared generators"; Req 10.5, 11.1).
 */
import fc from 'fast-check'
import { PI_TEXT, TOKEN_TABLE } from '../src/tokens'

/** Maximum length of a generated source line (Req 10.5). */
export const MAX_LINE_LENGTH = 80

/** A PRG line as fed to the assembler (structurally matches `PrgLine`). */
export interface GeneratedPrgLine {
  lineNo: number
  body: Uint8Array
}

/** One MVP_Charset character: code points `$20`–`$5F`. */
export const mvpChar: fc.Arbitrary<string> = fc
  .integer({ min: 0x20, max: 0x5f })
  .map(cp => String.fromCharCode(cp))

/** 0–80 MVP_Charset characters. */
export const mvpString: fc.Arbitrary<string> = fc.string({
  unit: mvpChar,
  maxLength: MAX_LINE_LENGTH,
})

const keywordTexts: readonly string[] = TOKEN_TABLE.map(e => e.text).filter(
  t => t !== PI_TEXT,
)

/** A Token_Table keyword spelling, never `PI_TEXT`. */
export const keywordText: fc.Arbitrary<string> = fc.constantFrom(
  ...keywordTexts,
)

/** A single MVP_Charset character other than the listed ones. */
function mvpCharExcept(excluded: string): fc.Arbitrary<string> {
  return mvpChar.filter(c => !excluded.includes(c))
}

/** Quote payload: MVP_Charset without `"` (so `?` is allowed). */
function quotePayload(maxLength: number): fc.Arbitrary<string> {
  return fc.string({ unit: mvpCharExcept('"'), maxLength })
}

/**
 * Concatenates the longest prefix of `segments` whose total length stays
 * within {@link MAX_LINE_LENGTH}. Cutting only at segment boundaries keeps
 * every structural invariant of the segments intact.
 */
function joinWithinBudget(segments: readonly string[]): string {
  let out = ''
  for (const s of segments) {
    if (out.length + s.length > MAX_LINE_LENGTH) break
    out += s
  }
  return out
}

/**
 * Round-trip-safe line for Properties 1 and 3 (Req 10.1, 10.3, 10.5):
 * keyword texts, single MVP_Charset characters other than `"` and `?`, and
 * closed `"…"` segments whose payload may contain `?`, optionally followed by
 * one unterminated `"…` segment as the final segment. `?` therefore occurs
 * only inside Quoted_Text. Length 0–80.
 */
export const safeLine: fc.Arbitrary<string> = fc
  .tuple(
    fc.array(
      fc.oneof(
        { arbitrary: keywordText, weight: 2 },
        { arbitrary: mvpCharExcept('"?'), weight: 5 },
        { arbitrary: quotePayload(12).map(p => `"${p}"`), weight: 1 },
      ),
      { maxLength: 40 },
    ),
    fc.option(
      quotePayload(20).map(p => `"${p}`),
      { freq: 4 },
    ),
  )
  .map(([segments, unterminated]) =>
    joinWithinBudget(
      unterminated === null ? segments : [...segments, unterminated],
    ),
  )

const DATA_OR_REM = /DATA|REM/

/**
 * Line for Property 2 (Req 10.2, 10.5): keyword texts and single MVP_Charset
 * characters with `?` allowed anywhere, no `"`, and no `DATA` or `REM`
 * substring. Length 0–80.
 */
export const printLine: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      {
        arbitrary: fc.constantFrom(
          ...keywordTexts.filter(t => !DATA_OR_REM.test(t)),
        ),
        weight: 2,
      },
      { arbitrary: mvpCharExcept('"'), weight: 5 },
      { arbitrary: fc.constant('?'), weight: 1 },
    ),
    { maxLength: 40 },
  )
  .map(joinWithinBudget)
  .filter(line => !DATA_OR_REM.test(line))

/**
 * Valid PRG line collection (Req 11.1): 0–100 lines with strictly increasing
 * integer `lineNo` in 0–63999 and bodies of 0–255 bytes in `$01`–`$FF`.
 */
export const prgLines: fc.Arbitrary<GeneratedPrgLine[]> = fc
  .uniqueArray(
    fc.record({
      lineNo: fc.integer({ min: 0, max: 63999 }),
      body: fc.uint8Array({ min: 0x01, max: 0xff, maxLength: 255 }),
    }),
    { maxLength: 100, selector: l => l.lineNo },
  )
  .map(lines => [...lines].sort((a, b) => a.lineNo - b.lineNo))

/**
 * Shared fast-check arbitraries for the `@revenant/ocr` property tests
 * (tasks.md 2.2; Req 15.10, 15.12).
 *
 * - {@link ocrLine}, {@link ocrPage}: lines and pages that meet the contract
 *   of Req 2.3–2.4 (one confidence per UTF-16 code unit, optional bboxes with
 *   non-decreasing `y0`).
 * - {@link listingRow}, {@link nonListingLine}, {@link rowSelectionPage}:
 *   listing rows (line numbers possibly written with Digit_Like characters)
 *   and blank, one-token and bad-first-token lines, with the expected result.
 * - {@link tesseractPage}: structural Tesseract `blocks` output with matching
 *   and mismatched symbol counts, empty lines, out-of-range confidences and
 *   junk `choices`.
 * - {@link visionTranscript}: transcript lines and the response content.
 * - {@link jsonValue}, {@link jsonConfig}, {@link recognizeOptions},
 *   {@link ocrImage}, {@link cacheEntry}: inputs of the cache.
 * - {@link truthfulLine}, {@link truthLines}: `lintOk` lines with the
 *   Dialect's checksum as the code.
 *
 * Every listing-like line is built in memory, so this file holds no
 * listing-shaped line (Req 15.12).
 */
import fc from 'fast-check'
import { lintOk, type DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import {
  MAX_DPI,
  MIN_DPI,
  type Bbox,
  type JsonValue,
  type OcrImage,
  type OcrLine,
  type OcrMediaType,
  type OcrPage,
  type RecognizeOptions,
} from '../src/types.ts'
import type { CacheEntry } from '../src/cache.ts'
import type { DropReason } from '../src/rows.ts'
import type { TruthLine } from '../src/accuracy.ts'

// ---------------------------------------------------------------------------
// Numbers and characters
// ---------------------------------------------------------------------------

/** Maps `-0` to `0`, so JSON round trips and `toEqual` agree. */
function noNegativeZero(x: number): number {
  return x === 0 ? 0 : x
}

/** A finite double without `-0`. */
export const finiteDouble: fc.Arbitrary<number> = fc
  .double({ noNaN: true, noDefaultInfinity: true })
  .map(noNegativeZero)

/** A confidence from 0 to 1 inclusive. */
export const confidence01: fc.Arbitrary<number> = fc
  .double({ min: 0, max: 1, noNaN: true })
  .map(noNegativeZero)

/** Printable ASCII `!`..`~`: every non-whitespace character a token may hold. */
export const TOKEN_CHARS: readonly string[] = Array.from(
  { length: 0x7e - 0x21 + 1 },
  (_, i) => String.fromCharCode(0x21 + i),
)

const DIGITS = '0123456789'

/** Whitespace runs used between tokens: spaces and tabs only. */
const gap: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(' ', '\t'),
  minLength: 1,
  maxLength: 3,
})
const optionalGap: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(' ', '\t'),
  maxLength: 2,
})

/** One whitespace-free token of printable ASCII. */
const token: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...TOKEN_CHARS),
  minLength: 1,
  maxLength: 6,
})

/** Text of an OCR line: any code points except `\n` and `\r`. */
export const ocrText: fc.Arbitrary<string> = fc
  .string({
    unit: fc.oneof(
      fc.constantFrom(...TOKEN_CHARS, ' ', '\t'),
      // One code point of any plane, so some lines hold surrogate pairs.
      fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }),
    ),
    maxLength: 30,
  })
  .map(s => s.replace(/[\n\r]/g, ' '))

// ---------------------------------------------------------------------------
// Lines and pages (Req 2.3, 2.4)
// ---------------------------------------------------------------------------

/** How a generated page carries bboxes. */
export type BboxMode = 'all' | 'none' | 'some'

const bboxStep = fc.record({
  dy: fc.integer({ min: 0, max: 80 }),
  height: fc.integer({ min: 0, max: 60 }),
  x0: fc.integer({ min: 0, max: 400 }),
  width: fc.integer({ min: 0, max: 2400 }),
  present: fc.boolean(),
})

/**
 * Valid lines for the given texts: one confidence from 0 to 1 per UTF-16 code
 * unit, and bboxes (in every line, none or some) whose `y0` never decreases.
 */
export function linesFor(texts: readonly string[]): fc.Arbitrary<OcrLine[]> {
  return fc
    .tuple(
      fc.tuple(
        ...texts.map(t =>
          fc.array(confidence01, { minLength: t.length, maxLength: t.length }),
        ),
      ),
      fc.array(bboxStep, { minLength: texts.length, maxLength: texts.length }),
      fc.constantFrom<BboxMode>('all', 'none', 'some'),
      fc.integer({ min: 0, max: 400 }),
    )
    .map(([confidences, steps, mode, top]) => {
      let y0 = top
      return texts.map((text, i) => {
        const step = steps[i]!
        y0 += step.dy
        const bbox: Bbox = {
          x0: step.x0,
          y0,
          x1: step.x0 + step.width,
          y1: y0 + step.height,
        }
        const keep = mode === 'all' || (mode === 'some' && step.present)
        return { text, confidence: confidences[i]!, bbox: keep ? bbox : null }
      })
    })
}

/** One valid OCR line (a page of one line). */
export const ocrLine: fc.Arbitrary<OcrLine> = ocrText.chain(text =>
  linesFor([text]).map(lines => lines[0]!),
)

/** A skew correction: usually 0, otherwise a small finite angle. */
const rotation: fc.Arbitrary<number> = fc.oneof(
  fc.constant(0),
  fc.double({ min: -0.5, max: 0.5, noNaN: true }).map(noNegativeZero),
)

/** A page that meets the contract, for the given adapter id. */
export function pageOfTexts(
  texts: readonly string[],
  adapter = 'fake',
): fc.Arbitrary<OcrPage> {
  return fc
    .tuple(linesFor(texts), rotation)
    .map(([lines, rotationRadians]) => ({ adapter, lines, rotationRadians }))
}

/** A page of up to 8 generated lines that meets the contract. */
export function ocrPage(adapter = 'fake'): fc.Arbitrary<OcrPage> {
  return fc
    .array(ocrText, { maxLength: 8 })
    .chain(texts => pageOfTexts(texts, adapter))
}

// ---------------------------------------------------------------------------
// Row selection (Req 3.1, 3.2, 15.1)
// ---------------------------------------------------------------------------

/**
 * Digit_Like characters of a dialect, from the Glossary definition: `c` whose
 * Confusion_Sets entry for `c`, or for `c` in uppercase, holds an ASCII digit.
 * Checked over printable ASCII, so it is independent of `rows.ts`.
 */
export function digitLikeChars(dialect: DialectPlugin): ReadonlySet<string> {
  const holdsDigit = (key: string): boolean =>
    Object.hasOwn(dialect.confusionSets, key) &&
    (dialect.confusionSets[key] ?? []).some(
      m => m.length === 1 && DIGITS.includes(m),
    )
  return new Set(
    TOKEN_CHARS.filter(c => holdsDigit(c) || holdsDigit(c.toUpperCase())),
  )
}

/** Characters a line-number token may hold: ASCII digits and Digit_Like. */
export function lineNumberChars(dialect: DialectPlugin): readonly string[] {
  const like = digitLikeChars(dialect)
  return TOKEN_CHARS.filter(c => DIGITS.includes(c) || like.has(c))
}

/** One generated line and what the Row_Selector should do with it. */
export interface RowCase {
  readonly text: string
  /** `null` for a listing row, otherwise the expected drop reason. */
  readonly reason: DropReason | null
}

/** The remaining tokens of a line: each preceded by a whitespace run. */
const moreTokens = (min: number): fc.Arbitrary<string> =>
  fc
    .array(fc.tuple(gap, token), { minLength: min, maxLength: 5 })
    .map(parts => parts.map(([g, t]) => g + t).join(''))

/** A listing row: a 1–5 character line number, then at least one token. */
export function listingRow(
  dialect: DialectPlugin = computeC64Proofreader2,
): fc.Arbitrary<RowCase> {
  const lineNo = fc.string({
    unit: fc.constantFrom(...lineNumberChars(dialect)),
    minLength: 1,
    maxLength: 5,
  })
  return fc
    .tuple(optionalGap, lineNo, moreTokens(1), optionalGap)
    .map(([lead, n, rest, trail]) => ({
      text: lead + n + rest + trail,
      reason: null,
    }))
}

/** A blank, one-token or bad-first-token line, with its drop reason. */
export function nonListingLine(
  dialect: DialectPlugin = computeC64Proofreader2,
): fc.Arbitrary<RowCase> {
  const numberChars = lineNumberChars(dialect)
  const badChars = TOKEN_CHARS.filter(c => !numberChars.includes(c))
  const numberRun = (min: number, max: number) =>
    fc.string({
      unit: fc.constantFrom(...numberChars),
      minLength: min,
      maxLength: max,
    })
  const blank = fc
    .string({ unit: fc.constantFrom(' ', '\t'), maxLength: 4 })
    .map((text): RowCase => ({ text, reason: 'blank' }))
  const oneToken = fc
    .tuple(optionalGap, token, optionalGap)
    .map(([a, t, b]): RowCase => ({ text: a + t + b, reason: 'one-token' }))
  const badFirst = fc.oneof(
    // Too long: six or more line-number characters.
    numberRun(6, 8),
    // A character that is neither a digit nor Digit_Like.
    fc
      .tuple(numberRun(0, 2), fc.constantFrom(...badChars), token, fc.boolean())
      .map(([pre, bad, post, withPost]) => pre + bad + (withPost ? post : '')),
  )
  const noLineNumber = fc
    .tuple(optionalGap, badFirst, moreTokens(1), optionalGap)
    .map(
      ([a, first, rest, b]): RowCase => ({
        text: a + first + rest + b,
        reason: 'no-line-number',
      }),
    )
  return fc.oneof(blank, oneToken, noLineNumber)
}

/** A page of listing rows interleaved with non-listing lines. */
export interface RowSelectionCase {
  readonly page: OcrPage
  readonly cases: readonly RowCase[]
  /** The listing rows, the same objects as in `page.lines`, in page order. */
  readonly rows: readonly OcrLine[]
  readonly dropped: readonly { index: number; reason: DropReason }[]
}

/** Up to 12 lines, each a listing row or a non-listing line, in any order. */
export function rowSelectionPage(
  dialect: DialectPlugin = computeC64Proofreader2,
): fc.Arbitrary<RowSelectionCase> {
  return fc
    .array(fc.oneof(listingRow(dialect), nonListingLine(dialect)), {
      maxLength: 12,
    })
    .chain(cases =>
      pageOfTexts(cases.map(c => c.text)).map(page => {
        const rows: OcrLine[] = []
        const dropped: { index: number; reason: DropReason }[] = []
        cases.forEach((c, index) => {
          if (c.reason === null) rows.push(page.lines[index]!)
          else dropped.push({ index, reason: c.reason })
        })
        return { page, cases, rows, dropped }
      }),
    )
}

// ---------------------------------------------------------------------------
// Tesseract block data (Req 5.4–5.8, 15.5, 15.8)
// ---------------------------------------------------------------------------

/** An alternative-character entry; the conversion must never read it. */
export interface TesseractLikeChoice {
  text: string
  confidence: number
}
export interface TesseractLikeSymbol {
  text: string
  confidence: number
}
export interface TesseractLikeWord {
  text: string
  confidence: number
  symbols: TesseractLikeSymbol[]
  choices: TesseractLikeChoice[]
}
export interface TesseractLikeLine {
  text: string
  confidence: number
  bbox: Bbox
  words: TesseractLikeWord[]
}
export interface TesseractLikeParagraph {
  lines: TesseractLikeLine[]
}
export interface TesseractLikeBlock {
  paragraphs: TesseractLikeParagraph[]
}
/** The structural subset of tesseract.js 7's `Page` that the adapter reads. */
export interface TesseractLikePage {
  blocks: TesseractLikeBlock[] | null
  rotateRadians?: number | null
}

/** A Tesseract confidence: usually 0–100, sometimes out of range. */
export const tesseractConfidence: fc.Arbitrary<number> = fc
  .oneof(
    { weight: 4, arbitrary: fc.double({ min: 0, max: 100, noNaN: true }) },
    { weight: 1, arbitrary: fc.constantFrom(-5, -0.5, 100.5, 140) },
    {
      weight: 1,
      arbitrary: fc.double({ min: -1000, max: 1000, noNaN: true }),
    },
  )
  .map(noNegativeZero)

/** Junk alternatives, filled in to show that they are never read. */
export const junkChoices: fc.Arbitrary<TesseractLikeChoice[]> = fc.array(
  fc.record({
    text: fc.string({ unit: 'binary', maxLength: 3 }),
    confidence: fc.double({ noNaN: false }),
  }),
  { maxLength: 3 },
)

/** How the symbol count of a generated line relates to its text. */
export type SymbolShape = 'match' | 'extra' | 'missing'

/** Most symbols a generated line can need (6 tokens of 6, plus one extra). */
const MAX_SYMBOLS = 37

type LineWithoutBbox = Omit<TesseractLikeLine, 'bbox'>

/** A line with text: words of symbols, one per non-space character or not. */
const tesseractTextLine: fc.Arbitrary<LineWithoutBbox> = fc
  .record({
    tokens: fc.array(
      fc.string({
        unit: fc.constantFrom(...TOKEN_CHARS),
        minLength: 1,
        maxLength: 6,
      }),
      { minLength: 1, maxLength: 6 },
    ),
    gaps: fc.array(fc.integer({ min: 1, max: 3 }), {
      minLength: 6,
      maxLength: 6,
    }),
    lead: fc.integer({ min: 0, max: 2 }),
    trail: fc.integer({ min: 0, max: 2 }),
    newline: fc.oneof(
      { weight: 4, arbitrary: fc.constant(true) },
      fc.constant(false),
    ),
    shape: fc.constantFrom<SymbolShape>('match', 'match', 'extra', 'missing'),
    lineConfidence: tesseractConfidence,
    wordConfidence: tesseractConfidence,
    symbolConfidences: fc.array(tesseractConfidence, {
      minLength: MAX_SYMBOLS,
      maxLength: MAX_SYMBOLS,
    }),
    choices: junkChoices,
    at: fc.nat(),
  })
  .map(g => {
    let next = 0
    const words: TesseractLikeWord[] = g.tokens.map(t => ({
      text: t,
      confidence: g.wordConfidence,
      symbols: [...t].map(ch => ({
        text: ch,
        confidence: g.symbolConfidences[next++]!,
      })),
      choices: g.choices.map(c => ({ ...c })),
    }))
    const word = words[g.at % words.length]!
    if (g.shape === 'extra') {
      word.symbols.push({ text: '?', confidence: g.symbolConfidences[next++]! })
    } else if (g.shape === 'missing') {
      word.symbols.splice(g.at % word.symbols.length, 1)
    }
    const body = g.tokens
      .map((t, i) => (i === 0 ? t : ' '.repeat(g.gaps[i - 1]!) + t))
      .join('')
    const text =
      ' '.repeat(g.lead) + body + ' '.repeat(g.trail) + (g.newline ? '\n' : '')
    return { text, confidence: g.lineConfidence, words }
  })

/** A line that is empty once its trailing line break is removed. */
const tesseractEmptyLine: fc.Arbitrary<LineWithoutBbox> = fc
  .tuple(fc.constantFrom('', '\n'), tesseractConfidence)
  .map(([text, confidence]) => ({ text, confidence, words: [] }))

/** One Tesseract line without its bbox. */
export const tesseractLine: fc.Arbitrary<LineWithoutBbox> = fc.oneof(
  { weight: 6, arbitrary: tesseractTextLine },
  { weight: 1, arbitrary: tesseractEmptyLine },
)

/**
 * Tesseract `blocks` output: up to 3 blocks of up to 3 paragraphs of up to 4
 * lines (or `blocks: null`), with valid line bboxes whose `y0` never
 * decreases in block, paragraph and line order, and a `rotateRadians` that is
 * absent, `null` or a small angle.
 */
export const tesseractPage: fc.Arbitrary<TesseractLikePage> = fc
  .record({
    blocks: fc.option(
      fc.array(
        fc.array(fc.array(tesseractLine, { maxLength: 4 }), { maxLength: 3 }),
        {
          maxLength: 3,
        },
      ),
      { nil: null, freq: 8 },
    ),
    steps: fc.array(bboxStep, { minLength: 36, maxLength: 36 }),
    rotate: fc.oneof(
      fc.constant(undefined),
      fc.constant(null),
      fc.double({ min: -0.3, max: 0.3, noNaN: true }).map(noNegativeZero),
    ),
  })
  .map(({ blocks, steps, rotate }) => {
    let i = 0
    let y0 = 0
    const withBoxes =
      blocks === null
        ? null
        : blocks.map(paragraphs => ({
            paragraphs: paragraphs.map(lines => ({
              lines: lines.map(line => {
                const step = steps[i++]!
                y0 += step.dy
                const bbox: Bbox = {
                  x0: step.x0,
                  y0,
                  x1: step.x0 + step.width,
                  y1: y0 + step.height,
                }
                return { ...line, bbox }
              }),
            })),
          }))
    const page: TesseractLikePage = { blocks: withBoxes }
    if (rotate !== undefined) page.rotateRadians = rotate
    return page
  })

/** The Tesseract lines of a page in block, paragraph and line order. */
export function tesseractLines(page: TesseractLikePage): TesseractLikeLine[] {
  return (page.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines))
}

/** A deep copy of `page` with every word's `choices` replaced. */
export function withChoices(
  page: TesseractLikePage,
  choices: readonly TesseractLikeChoice[],
): TesseractLikePage {
  const copy: TesseractLikePage = structuredClone(page)
  for (const line of tesseractLines(copy)) {
    for (const word of line.words) word.choices = choices.map(c => ({ ...c }))
  }
  return copy
}

// ---------------------------------------------------------------------------
// Vision transcripts (Req 7.5, 15.7)
// ---------------------------------------------------------------------------

/** Printable ASCII without the backtick, so no line looks like a fence. */
const TRANSCRIPT_CHARS = [' ', ...TOKEN_CHARS.filter(c => c !== '`')]

/** A transcript and the response content that should parse back to it. */
export interface VisionTranscript {
  /** Lines with no line break, each non-empty after trimming. */
  readonly lines: readonly string[]
  /** The lines joined by `\n` or `\r\n`, maybe with blank lines and a fence. */
  readonly content: string
}

const transcriptLine: fc.Arbitrary<string> = fc
  .string({
    unit: fc.constantFrom(...TRANSCRIPT_CHARS),
    minLength: 1,
    maxLength: 40,
  })
  .filter(s => s.trim() !== '')

/** Blank lines that may sit between transcript lines. */
const blankRun: fc.Arbitrary<string[]> = fc.array(
  fc.constantFrom('', ' ', '\t', '  '),
  {
    maxLength: 2,
  },
)

/** A transcript of 1–12 lines and a response content built from it. */
export const visionTranscript: fc.Arbitrary<VisionTranscript> = fc
  .record({
    lines: fc.array(transcriptLine, { minLength: 1, maxLength: 12 }),
    blanks: fc.array(blankRun, { minLength: 12, maxLength: 12 }),
    withBlanks: fc.boolean(),
    eol: fc.constantFrom('\n', '\r\n'),
    fence: fc.constantFrom(null, '```', '```text'),
    finalEol: fc.boolean(),
  })
  .map(g => {
    const out = g.lines.flatMap((line, i) =>
      g.withBlanks && i > 0 ? [...g.blanks[i]!, line] : [line],
    )
    const framed = g.fence === null ? out : [g.fence, ...out, '```']
    const content = framed.join(g.eol) + (g.finalEol ? g.eol : '')
    return { lines: g.lines, content }
  })

// ---------------------------------------------------------------------------
// JSON, options, images and cache entries (Req 9, 10, 15.2–15.4)
// ---------------------------------------------------------------------------

/** Rebuilds `v` as plain objects without `-0` or a `__proto__` key. */
function plainJson(v: unknown): JsonValue {
  if (typeof v === 'number') return noNegativeZero(v)
  if (Array.isArray(v)) return v.map(plainJson)
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => k !== '__proto__')
        .map(([k, x]) => [k, plainJson(x)]),
    )
  }
  return v as JsonValue
}

/** Any JSON value, as plain objects and arrays, without `-0`. */
export const jsonValue: fc.Arbitrary<JsonValue> = fc
  .jsonValue({ maxDepth: 3 })
  .map(plainJson)

const objectKey: fc.Arbitrary<string> = fc
  .string({ maxLength: 8 })
  .filter(k => k !== '__proto__')

/** A JSON object, as an adapter config usually is. */
export const jsonConfig: fc.Arbitrary<{ readonly [k: string]: JsonValue }> = fc
  .uniqueArray(fc.tuple(objectKey, jsonValue), {
    maxLength: 6,
    selector: ([k]) => k,
  })
  .map(entries => Object.fromEntries(entries))

/**
 * A deep copy of `v` with every object's keys inserted in reverse order.
 * (Integer-like keys keep their numeric order: JavaScript sorts them first.)
 */
export function reverseKeys<T extends JsonValue>(v: T): T
export function reverseKeys(v: JsonValue): JsonValue {
  if (Array.isArray(v)) return v.map(x => reverseKeys(x))
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v)
        .reverse()
        .map(([k, x]) => [k, reverseKeys(x)]),
    )
  }
  return v
}

/**
 * Recognize_Options: `{}` or a valid `dpi`, as a plain object (fast-check
 * otherwise may build it without a prototype, which JSON cannot round trip).
 */
export const recognizeOptions: fc.Arbitrary<RecognizeOptions> = fc.record(
  { dpi: fc.integer({ min: MIN_DPI, max: MAX_DPI }) },
  { requiredKeys: [], noNullPrototype: true },
)

/** Every media type an adapter accepts. */
export const MEDIA_TYPES: readonly OcrMediaType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
]

/** An image: arbitrary bytes (not decodable) and a media type. */
export const ocrImage: fc.Arbitrary<OcrImage> = fc.record({
  bytes: fc.uint8Array({ maxLength: 64 }),
  mediaType: fc.constantFrom(...MEDIA_TYPES),
})

/** An adapter id: lowercase letters, digits and `-`. */
export const adapterId: fc.Arbitrary<string> = fc.stringMatching(
  /^[a-z][a-z0-9-]{0,11}$/,
)

/** A lowercase hex SHA-256. */
export const sha256HexString: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'0123456789abcdef'),
  minLength: 64,
  maxLength: 64,
})

/** A provenance record of version strings. */
export const provenance: fc.Arbitrary<Readonly<Record<string, string>>> = fc
  .uniqueArray(fc.tuple(objectKey, fc.string({ maxLength: 12 })), {
    maxLength: 4,
    selector: ([k]) => k,
  })
  .map(entries => Object.fromEntries(entries))

/** A Cache_Entry that meets the schema of Req 9.4 and the page contract. */
export const cacheEntry: fc.Arbitrary<CacheEntry> = fc
  .record({
    key: sha256HexString,
    id: adapterId,
    config: jsonValue,
    options: recognizeOptions,
    sha256: sha256HexString,
    byteLength: fc.nat({ max: 50_000_000 }),
    mediaType: fc.constantFrom(...MEDIA_TYPES),
    provenance,
  })
  .chain(g =>
    ocrPage(g.id).map(
      (page): CacheEntry => ({
        schemaVersion: 1,
        key: g.key,
        identity: { id: g.id, config: g.config },
        options: g.options,
        image: {
          sha256: g.sha256,
          byteLength: g.byteLength,
          mediaType: g.mediaType,
        },
        provenance: g.provenance,
        page,
      }),
    ),
  )

// ---------------------------------------------------------------------------
// Truthful lines (Req 14, 15.9)
// ---------------------------------------------------------------------------

/** Longest generated program text, inside the 79-column Typesetter row. */
export const MAX_TEXT_LENGTH = 60

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

const varName: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...LETTERS),
    fc.option(fc.integer({ min: 0, max: 9 }), { nil: undefined }),
  )
  .map(([letter, digit]) =>
    digit === undefined ? letter : `${letter}${digit}`,
  )

const num: fc.Arbitrary<string> = fc.integer({ min: 0, max: 65535 }).map(String)

/** Quoted or REM payload: uppercase letters, digits and punctuation, no `"`. */
const payload: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...`${LETTERS}0123456789 .,;:!-*/`),
  maxLength: 12,
})

/** One BASIC V2 statement from a fixed set of shapes. */
const statement: fc.Arbitrary<string> = fc.oneof(
  payload.map(p => `PRINT "${p}"`),
  fc.tuple(varName, num).map(([v, n]) => `${v}=${n}`),
  num.map(n => `GOTO ${n}`),
  fc.tuple(num, num).map(([a, b]) => `POKE ${a},${b}`),
  fc.tuple(varName, num, num).map(([v, n, t]) => `IF ${v}=${n} THEN ${t}`),
  fc.tuple(varName, num, num).map(([v, a, b]) => `FOR ${v}=${a} TO ${b}`),
  varName.map(v => `NEXT ${v}`),
  payload.map(p => `REM ${p}`),
)

/** Program text: 1–3 statements joined by `:`, trimmed and `lintOk`. */
export const programText: fc.Arbitrary<string> = fc
  .array(statement, { minLength: 1, maxLength: 3 })
  .map(statements => statements.join(':'))
  .filter(
    text =>
      text.length <= MAX_TEXT_LENGTH &&
      text === text.trim() &&
      !/^[0-9]/.test(text) &&
      lintOk(text),
  )

/** A truth line whose code is the Dialect's checksum of its number and text. */
export function truthfulLine(
  dialect: DialectPlugin = computeC64Proofreader2,
): fc.Arbitrary<TruthLine> {
  return fc
    .tuple(fc.integer({ min: 0, max: 63999 }), programText)
    .map(([lineNo, text]) => ({
      lineNo,
      text,
      code: dialect.checksum(lineNo, text),
    }))
}

/** Up to `maxLength` truthful lines with strictly ascending line numbers. */
export function truthLines(
  dialect: DialectPlugin = computeC64Proofreader2,
  maxLength = 8,
): fc.Arbitrary<TruthLine[]> {
  return fc
    .uniqueArray(fc.integer({ min: 0, max: 63999 }), { maxLength })
    .chain(numbers =>
      fc
        .array(programText, {
          minLength: numbers.length,
          maxLength: numbers.length,
        })
        .map(texts =>
          [...numbers]
            .sort((a, b) => a - b)
            .map((lineNo, i) => ({
              lineNo,
              text: texts[i]!,
              code: dialect.checksum(lineNo, texts[i]!),
            })),
        ),
    )
}

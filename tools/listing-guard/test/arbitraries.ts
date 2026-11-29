/**
 * Shared fast-check arbitraries for the listing-guard tests
 * (design.md "Shared generators"; Req 10.1, 10.2, 10.4, 10.5).
 *
 * Every generator is built so its shape is decided by construction, not by
 * filtering through the scanner under test:
 *
 * - `listingLine` is always a Listing_Line and never a Byte_Dump_Line.
 * - `byteDumpLine` is always a Byte_Dump_Line and never a Listing_Line.
 * - `ordinaryLine` is never either.
 *
 * `scan.test.ts` checks these claims over large samples.
 */
import fc from 'fast-check'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** First path segments that make a path exempt (Req 10.4). Hard-coded so the
 *  generators do not depend on the module under test. */
const EXEMPT_FIRST_SEGMENTS: readonly string[] = ['corpus', 'local']

/** A string of `minLength`–`maxLength` characters drawn from `alphabet`. */
function stringOf(
  alphabet: string,
  minLength: number,
  maxLength: number,
): fc.Arbitrary<string> {
  return fc.string({
    unit: fc.constantFrom(...alphabet.split('')),
    minLength,
    maxLength,
  })
}

/** Two hex digits for a byte value, in the given case. */
function hexByte(value: number, upper: boolean): string {
  const hex = value.toString(16).padStart(2, '0')
  return upper ? hex.toUpperCase() : hex
}

/** A byte value 0–255. */
const byteValue: fc.Arbitrary<number> = fc.integer({ min: 0, max: 255 })

/** 8–16 byte values: enough for one Byte_Dump_Line. */
const dumpBytes: fc.Arbitrary<number[]> = fc.array(byteValue, {
  minLength: 8,
  maxLength: 16,
})

/** 0–`max` spaces. */
function spaces(max: number): fc.Arbitrary<string> {
  return fc.integer({ min: 0, max }).map((n) => ' '.repeat(n))
}

/** A C64 BASIC line number, 0–63999. */
const basicLineNo: fc.Arbitrary<number> = fc.integer({ min: 0, max: 63999 })

/** A 2–3 character checksum code of `A–Z0–9`. */
const checksumCode: fc.Arbitrary<string> = stringOf(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  2,
  3,
)

// ---------------------------------------------------------------------------
// listingLine
// ---------------------------------------------------------------------------

/**
 * BASIC keyword spellings that start a listing line's program text. None is
 * exactly two hex digits, so the text after the line number can never
 * continue a hex dump.
 */
const BASIC_KEYWORDS: readonly string[] = [
  'PRINT',
  'GOTO',
  'GOSUB',
  'POKE',
  'IF',
  'FOR',
  'NEXT',
  'INPUT',
  'REM',
  'LET',
  'RETURN',
  'END',
  'DATA',
  'READ',
  'SYS',
  'GET',
  'DIM',
  'ON',
  'CLR',
  'RUN',
]

/** Program-text characters after the keyword. No comma, so no comma run. */
const LISTING_TEXT_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"=+-*/:;()$ '

/**
 * A printed type-in listing line: `${indent}${lineNo} ${keyword}${rest} ${code}`
 * with `lineNo` 0–63999 (sometimes zero-padded to 5 digits), an indent of
 * 0–4 spaces or tabs, 0–40 program-text characters after the keyword, a
 * 2–3 character checksum code, and sometimes trailing spaces or a `\r`.
 */
export const listingLine: fc.Arbitrary<string> = fc
  .record({
    indent: stringOf(' \t', 0, 4),
    lineNo: basicLineNo,
    padded: fc.boolean(),
    keyword: fc.constantFrom(...BASIC_KEYWORDS),
    rest: stringOf(LISTING_TEXT_CHARS, 0, 40),
    code: checksumCode,
    trailing: fc.constantFrom('', '', ' ', '   ', '\t', '\r', ' \r'),
  })
  .map(({ indent, lineNo, padded, keyword, rest, code, trailing }) => {
    const number = padded ? String(lineNo).padStart(5, '0') : String(lineNo)
    return `${indent}${number} ${keyword}${rest} ${code}${trailing}`
  })

// ---------------------------------------------------------------------------
// byteDumpLine
// ---------------------------------------------------------------------------

/**
 * Form (a): `[<lineNo> ]DATA <v1>,…,<vk>[ <code>]`, decimal values joined by
 * `,` with no spaces. A line with both a line number and a checksum code
 * would also be a Listing_Line, so this form carries at most one of them.
 */
const dataLine: fc.Arbitrary<string> = fc
  .record({
    values: dumpBytes,
    extra: fc.constantFrom('none', 'lineNo', 'code'),
    lineNo: basicLineNo,
    code: checksumCode,
  })
  .map(({ values, extra, lineNo, code }) => {
    const head = extra === 'lineNo' ? `${lineNo} ` : ''
    const tail = extra === 'code' ? ` ${code}` : ''
    return `${head}DATA ${values.join(',')}${tail}`
  })

/**
 * Form (b): an array literal line such as `  0xa9, 0x00, …,` or
 * `$A9,$00,…`, sometimes wrapped in `[ ]`, with random hex-digit case. The
 * `0x` prefix stays lowercase because only `0x` is a hex literal.
 */
const arrayLiteralLine: fc.Arbitrary<string> = fc
  .record({
    values: dumpBytes,
    indent: spaces(4),
    prefix: fc.constantFrom('0x', '$'),
    upper: fc.boolean(),
    separator: fc.constantFrom(',', ', '),
    brackets: fc.boolean(),
    trailingComma: fc.boolean(),
  })
  .map(({ values, indent, prefix, upper, separator, brackets, trailingComma }) => {
    const body = values
      .map((v) => `${prefix}${hexByte(v, upper)}`)
      .join(separator)
    const inner = brackets ? `[${body}]` : body
    return `${indent}${inner}${trailingComma ? ',' : ''}`
  })

/** A byte as it appears in a hex dump's ASCII column: `a`–`z` or `.`. */
function asciiColumnChar(value: number): string {
  return value >= 0x61 && value <= 0x7a ? String.fromCharCode(value) : '.'
}

/**
 * Form (c): a hex dump `[>C:]0801  a9 00 8d …[  ascii]`: a 4-digit hex
 * address with an optional `>C:` or `.` prefix and optional `:` suffix, then
 * the bytes as two-digit hex in random case, then sometimes an ASCII column
 * of `a`–`z` and `.`.
 *
 * With no prefix, no `:` and an all-decimal address, the line would be a
 * Listing_Line whenever its last byte is all digits or uppercase, so such
 * lines always end with the ASCII column, whose last character is never
 * `A–Z` or `0–9`.
 */
const hexDumpLine: fc.Arbitrary<string> = fc
  .record({
    values: dumpBytes,
    prefix: fc.constantFrom('', '>C:', '.'),
    address: fc.integer({ min: 0, max: 0xffff }),
    colon: fc.boolean(),
    upper: fc.boolean(),
    ascii: fc.boolean(),
  })
  .map(({ values, prefix, address, colon, upper, ascii }) => {
    const addr = hexByte(address >> 8, upper) + hexByte(address & 0xff, upper)
    const listingShaped = prefix === '' && !colon && /^\d{4}$/.test(addr)
    const bytes = values.map((v) => hexByte(v, upper)).join(' ')
    const column =
      ascii || listingShaped ? `  ${values.map(asciiColumnChar).join('')}` : ''
    return `${prefix}${addr}${colon ? ':' : ''}  ${bytes}${column}`
  })

/**
 * A Byte_Dump_Line in one of three forms (a DATA line, an array literal
 * line, a hex dump), each with 8–16 values from 0 to 255. Never a
 * Listing_Line.
 */
export const byteDumpLine: fc.Arbitrary<string> = fc.oneof(
  dataLine,
  arrayLiteralLine,
  hexDumpLine,
)

// ---------------------------------------------------------------------------
// ordinaryLine
// ---------------------------------------------------------------------------

/**
 * Lowercase prose words. None is exactly two hex digits (such as `be` or
 * `ad`) or four hex digits (such as `face`), so prose never forms a hex dump.
 */
const PROSE_WORDS: readonly string[] = [
  'the',
  'guard',
  'scans',
  'every',
  'tracked',
  'file',
  'for',
  'listing',
  'lines',
  'and',
  'byte',
  'dumps',
  'only',
  'when',
  'this',
  'repository',
  'tests',
  'run',
  'in',
  'node',
  'with',
  'a',
  'of',
  'to',
  'is',
  'it',
  'on',
  'checksum',
  'code',
  'program',
  'emulator',
  'magazine',
  'page',
  'photo',
  'repair',
  'token',
  'parser',
  'returns',
  'value',
  'string',
  'number',
  'path',
  'empty',
  'never',
]

/** Lowercase camelCase-ready words for identifiers. */
const IDENT_WORDS: readonly string[] = [
  'line',
  'count',
  'text',
  'path',
  'result',
  'finding',
  'token',
  'body',
  'listing',
  'dump',
  'value',
  'index',
  'bytes',
  'options',
  'files',
]

/** 1–`max` prose words joined by single spaces. */
function prose(max: number): fc.Arbitrary<string> {
  return fc
    .array(fc.constantFrom(...PROSE_WORDS), { minLength: 1, maxLength: max })
    .map((words) => words.join(' '))
}

/** A camelCase identifier of 1–3 words, e.g. `lineCount`. */
const identifier: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...IDENT_WORDS), { minLength: 1, maxLength: 3 })
  .map((words) =>
    words
      .map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(''),
  )

/** Code indentation: 0–8 spaces. */
const codeIndent: fc.Arbitrary<string> = spaces(8)

/** A short TypeScript expression with at most one number. */
const tsExpression: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0, max: 99999 }).map(String),
  fc.constantFrom(...PROSE_WORDS).map((w) => `'${w}'`),
  fc
    .tuple(identifier, identifier)
    .map(([callee, arg]) => `${callee}(${arg})`),
  fc.constantFrom('[]', '{}', 'true', 'false', 'null', 'undefined'),
)

/** TypeScript-like lines: declarations, imports, comments, braces. */
const tsLine: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(codeIndent, fc.constantFrom('const', 'let'), identifier, tsExpression)
    .map(([indent, kw, name, expr]) => `${indent}${kw} ${name} = ${expr}`),
  fc
    .tuple(identifier, fc.constantFrom(...IDENT_WORDS))
    .map(([name, mod]) => `import { ${name} } from './${mod}.ts'`),
  fc
    .tuple(identifier, fc.constantFrom('vitest', 'fast-check', 'node:fs'))
    .map(([name, mod]) => `import ${name} from '${mod}'`),
  fc
    .tuple(codeIndent, prose(10))
    .map(([indent, comment]) => `${indent}// ${comment}`),
  fc
    .tuple(codeIndent, identifier, identifier)
    .map(
      ([indent, name, param]) =>
        `${indent}export function ${name}(${param}: string): boolean {`,
    ),
  fc
    .tuple(codeIndent, identifier)
    .map(([indent, name]) => `${indent}return ${name}`),
  fc
    .tuple(codeIndent, fc.constantFrom('}', '})', ']', '},', '} else {'))
    .map(([indent, brace]) => `${indent}${brace}`),
)

/** Markdown-like lines: headings, bullets, numbered items, prose. */
const markdownLine: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(fc.constantFrom('#', '##', '###'), prose(5))
    .map(
      ([hashes, title]) =>
        `${hashes} ${title.charAt(0).toUpperCase()}${title.slice(1)}`,
    ),
  prose(12).map((text) => `- ${text}`),
  fc
    .tuple(fc.integer({ min: 1, max: 99 }), prose(12))
    .map(([n, text]) => `${n}. ${text}`),
  fc
    .tuple(prose(16), fc.constantFrom('', '.', ':'))
    .map(([text, end]) => `${text}${end}`),
)

/**
 * 8–16 integers each 256–65535 (for example a list of line numbers), in
 * decimal or `0x` hex. Every value exceeds 255, so no run qualifies
 * (Req 10.5).
 */
const largeIntegerList: fc.Arbitrary<string> = fc
  .record({
    values: fc.array(fc.integer({ min: 256, max: 65535 }), {
      minLength: 8,
      maxLength: 16,
    }),
    hex: fc.boolean(),
    separator: fc.constantFrom(',', ', '),
    declared: fc.boolean(),
    name: identifier,
  })
  .map(({ values, hex, separator, declared, name }) => {
    const body = values
      .map((v) => (hex ? `0x${v.toString(16)}` : String(v)))
      .join(separator)
    return declared ? `const ${name} = [${body}]` : `  ${body},`
  })

/** 1–7 byte values in any literal style: too short to be a dump line. */
const shortByteArray: fc.Arbitrary<string> = fc
  .record({
    values: fc.array(byteValue, { minLength: 1, maxLength: 7 }),
    style: fc.constantFrom('decimal', '0x', '$'),
    upper: fc.boolean(),
    name: identifier,
    data: fc.boolean(),
  })
  .map(({ values, style, upper, name, data }) => {
    const literals = values.map((v) =>
      style === 'decimal' ? String(v) : `${style}${hexByte(v, upper)}`,
    )
    return data
      ? `DATA ${literals.join(',')}`
      : `const ${name} = [${literals.join(', ')}]`
  })

/** An empty or whitespace-only line. */
const blankLine: fc.Arbitrary<string> = fc.constantFrom('', ' ', '    ', '\t')

/**
 * A line of ordinary TypeScript or Markdown, a list of 8–16 integers above
 * 255, a byte array of 1–7 values, or a blank line. Never a Listing_Line or
 * a Byte_Dump_Line.
 */
export const ordinaryLine: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: tsLine, weight: 4 },
  { arbitrary: markdownLine, weight: 4 },
  { arbitrary: largeIntegerList, weight: 1 },
  { arbitrary: shortByteArray, weight: 1 },
  { arbitrary: blankLine, weight: 1 },
)

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** One path segment of 1–12 characters of `[a-z0-9-]`. */
const pathSegment: fc.Arbitrary<string> = stringOf(
  'abcdefghijklmnopqrstuvwxyz0123456789-',
  1,
  12,
)

/** A file extension. */
const extension: fc.Arbitrary<string> = fc.constantFrom(
  'ts',
  'md',
  'json',
  'bas',
  'txt',
  'yml',
)

/**
 * A repository-relative path of 1–4 `[a-z0-9-]` segments, the last with an
 * extension, whose first segment is not `corpus` or `local`.
 */
export const nonExemptPath: fc.Arbitrary<string> = fc
  .tuple(fc.array(pathSegment, { minLength: 1, maxLength: 4 }), extension)
  .map(([segments, ext]) => `${segments.join('/')}.${ext}`)
  .filter((path) => !EXEMPT_FIRST_SEGMENTS.includes(path.split('/')[0] ?? ''))

/**
 * A path under `corpus/` or `local/` with 1–3 further segments, sometimes
 * with a leading `./` or with `\` separators.
 */
export const exemptPath: fc.Arbitrary<string> = fc
  .record({
    root: fc.constantFrom(...EXEMPT_FIRST_SEGMENTS),
    dirs: fc.array(pathSegment, { minLength: 0, maxLength: 2 }),
    file: pathSegment,
    ext: extension,
    leadingDot: fc.boolean(),
    backslash: fc.boolean(),
  })
  .map(({ root, dirs, file, ext, leadingDot, backslash }) => {
    const path = [root, ...dirs, `${file}.${ext}`].join(backslash ? '\\' : '/')
    return `${leadingDot ? './' : ''}${path}`
  })

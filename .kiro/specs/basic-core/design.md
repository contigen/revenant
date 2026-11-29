# Design Document

## Overview

`basic-core` is the `@revenant/core` package: a pure, deterministic TypeScript library that implements the Commodore BASIC V2 language layer for Revenant. It has no I/O and no runtime dependencies. Every operation is a plain function (or small class for structured errors) so that later specs (OCR, checksum repair, dialect plugins, emulator) can import a stable type layer and call language operations freely, including from hot loops and property tests.

The package provides six capabilities:

1. **Shared domain types** (`types.ts`) — `ListingLine`, `Candidate`, `LineStatus`, `LineResult`, `DialectPlugin`.
2. **Token table** (`tokens.ts`) — the authoritative BASIC V2 keyword↔byte mapping, `PI_TEXT`, and the placeholder helper for bytes `$CC`–`$FE`.
3. **Tokenizer** (`tokenize.ts`) — a ROM-faithful crunch of one source line into token bytes, with an extension-point hook for a future `{CLR}`-style notation.
4. **Detokenizer** (`detokenize.ts`) — total conversion of a token-byte body back to text (never throws).
5. **PRG assembler/parser** (`prg.ts`) — assemble ordered tokenized lines into a PRG image and parse one back, with non-fatal warnings.
6. **Linter** (`lint.ts`) and **listing-line parser** (`listing.ts`) — a fast heuristic lint over a single line, and a generic parser that splits a raw listing line into line number, text, and checksum code.

The guiding constraint is fidelity: the tokenizer reproduces _observed_ C64 ROM crunch behaviour, including quirks such as `FORT=` → `FOR` `T=` (`$81 $54 $B2`), rather than any idealised BASIC semantics. Correctness is verified primarily with `fast-check` property tests, backed by example unit tests for every concrete case in the requirements and a differential parity test against VICE's `petcat`.

### Scope and research notes

- `petcat` is VICE's text/PETSCII/BASIC conversion utility. Tokenizing uses `-w<version>`; BASIC V2 is `-w2`. `-o <name>` sets the output PRG, and `--` ends flag parsing so the input listing path follows. Source is expected with **lowercase** keywords because of how PETSCII maps to the unshifted character set; uppercase ASCII letters in the input text are treated differently from lowercase. Content rephrased from the [VICE manual](https://vice-emu.sourceforge.io/vice_16.html) and a [petcat usage write-up](https://techtinkering.com/articles/tokenize-detokenize-commodore-basic-programs-using-petcat/). Content was rephrased for compliance with licensing restrictions.
- Consequence for Req 12.4: our MVP text is uppercase ASCII `A`–`Z`, which the Tokenizer treats as bytes `$41`–`$5A`. To make `petcat -w2` emit those same letter bytes, the parity test writes a case-converted copy of each line to petcat's input listing (expected: lowercase the `A`–`Z` letters). The brace notation `{...}` is a petcat escape syntax, so the parity generator must avoid any substring petcat would read as an escape. The exact `petcat` flags, case rule, and excluded sequences are to be **verified during implementation and recorded in `docs/decisions.md`** (Req 12.4).

## Architecture

```mermaid
flowchart LR
  subgraph core["@revenant/core"]
    types["types.ts\nListingLine, Candidate,\nLineStatus, LineResult,\nDialectPlugin"]
    tokens["tokens.ts\nTOKEN_TABLE, PI_TEXT,\nplaceholder()"]
    tok["tokenize.ts\ncrunch()"]
    detok["detokenize.ts\ndetokenize()"]
    prg["prg.ts\nassemblePrg() / parsePrg()"]
    lint["lint.ts\nlint()"]
    listing["listing.ts\nparseListingLine()"]
    index["index.ts (barrel)"]
  end

  tokens --> tok
  tokens --> detok
  tok --> lint
  tok --> prg
  tok --> detok
  types --> listing
  index --- types & tokens & tok & detok & prg & lint & listing
```

Data flow for a recovered line (later specs): a raw listing line → `parseListingLine` → `ListingLine`; its `text` → `lint` (filter) and `crunch` (bytes); many lines' bytes → `assemblePrg` → PRG image → emulator. `detokenize` and `parsePrg` support display and round-trip verification.

**Dependency direction.** `tokens.ts` is the shared leaf used by both `tokenize.ts` and `detokenize.ts`, satisfying the "single authoritative mapping" rule (Req 2.5). `lint.ts` and `prg.ts` depend on `tokenize.ts`. `types.ts` is standalone. `index.ts` re-exports the public surface, which is the `@revenant/core` entry point (Req 1.6).

### Error handling strategy

Pure library code never does I/O and never logs. Operations report failure in one of two shapes, chosen per requirement:

- **Thrown typed errors** where the requirement says "signal an error … and return no result": `CharsetError` (tokenizer, Req 5.3), `PrgAssemblyError` (Req 6.5–6.7, 6.9), `PrgParseError` (Req 7.4), `ListingParserConfigError` (Req 9.5). Each carries the structured fields the requirement names (offsets, indices, line numbers, truncation case).
- **In-band results** where the requirement says "return null" (`parseListingLine` rejection, Req 9.2) or "include a warning" (`parsePrg` non-standard load address / link mismatch, Req 7.6, 7.7): the parser returns a result object with a `warnings` array rather than throwing.

`detokenize` and `lint` are declared total: they never throw for any input (Req 4.6/4.7, Req 8.1).

## Components and Interfaces

### types.ts

```ts
export interface ListingLine {
  lineNo: number // 0–63999
  text: string // statement text, no line number, no code
  code: string // printed checksum code
  confidence?: number[] // one per char of text, each 0.0–1.0
}

export interface Candidate {
  lineNo: number
  text: string
  code: string
  edits: number // non-negative integer edit count from source
  lintOk: boolean // true iff zero lint errors
}

export type LineStatus = 'VERIFIED' | 'AMBIGUOUS' | 'UNRESOLVED'

export interface LineResult {
  source: ListingLine
  status: LineStatus
  candidates: Candidate[]
  chosen?: Candidate // an element of candidates
}

export interface DialectPlugin {
  id: string
  codeAlphabet: string
  confusionSets: Record<string, string[]>
  parseListingLine: (raw: string) => ListingLine | null
  checksum: (lineNo: number, text: string) => string
  tokenize: (text: string) => Uint8Array
  emulatorProfile: 'c64'
}
```

These are compile-time contracts (Req 1). The literal union `LineStatus` makes any other string a type error (Req 1.3); required vs optional fields are enforced by strict-mode structural typing (Req 1.7). No runtime code is needed for Req 1 beyond exporting the types from `index.ts` (Req 1.6).

### tokens.ts

```ts
export const PI_TEXT = '\u03C0' // 'π' — text form of $FF (Req 2.2)

export interface TokenEntry {
  byte: number
  text: string
}

// 76 entries, $80–$CB, ascending byte order (Req 2.1, 2.3).
export const TOKEN_TABLE: readonly TokenEntry[]

// Reverse map byte → keyword text for the detokenizer (Req 2.5, 4.1).
export const KEYWORD_BY_BYTE: ReadonlyMap<number, string>

// Keyword entries bucketed by first character, byte order preserved
// within each bucket, for first-match crunch in O(1) bucket lookup (perf).
export const KEYWORDS_BY_FIRST_CHAR: ReadonlyMap<number, readonly TokenEntry[]>

// Placeholder_Notation for a non-keyword byte $80–$FE: '{$CC}' etc. (Req 2.4, 4.6)
export function placeholder(byte: number): string // `{$` + hex2(byte) + `}`
```

`TOKEN_TABLE` is defined once as the literal 76-entry list from Req 2.1 (`$80 END` … `$CB GO`), the single source of truth. Both derived maps are built from it at module load, guaranteeing tokenizer and detokenizer share the mapping (Req 2.5). `PI_TEXT` (`π`, U+03C0) is exported as a separate constant and is **not** a `TOKEN_TABLE` entry: byte `$FF` is handled directly in the detokenizer (Req 4.2, 2.2), and because `π` is outside MVP_Charset the tokenizer rejects it (Req 5.3) — it is not a crunchable keyword.

### tokenize.ts

```ts
export interface TokenizeOptions {
  // Extension point reserved for a future {CLR}-style PETSCII notation (Req 5.6).
  // MVP leaves it undefined and NEVER invokes it for MVP_Charset input, so output
  // for all-MVP_Charset input is byte-identical to the no-option behaviour.
  escapeHandler?: (
    text: string,
    index: number,
  ) => { bytes: number[]; next: number } | null
}

export class CharsetError extends Error {
  readonly offset: number // 0-based offset of first offending char (Req 5.3)
  readonly codePoint: number // its code point
}

// MVP_Charset: code points $20–$5F inclusive (Req 5.1).
export const MVP_CHARSET_MIN = 0x20
export const MVP_CHARSET_MAX = 0x5f

// Crunch one source line → token bytes (no line-number/link framing).
export function crunch(text: string, options?: TokenizeOptions): Uint8Array
```

**Charset gate (Req 5.2/5.3).** Before crunching, scan the string. The first character whose code point is outside `$20`–`$5F` (lowercase letters, `{`, `}`, backtick, `|`, `~`, DEL, any control char incl. CR/LF, anything `> $7F` incl. `π`) throws `CharsetError{offset, codePoint}` and produces no bytes. (The `escapeHandler` hook, when present, may consume `{...}` runs before this gate rejects `{`; MVP registers no handler, so braces are rejected.)

**Crunch loop.** A single left-to-right pass with an explicit state machine:

- **normal** — the only state that matches keywords. At each position:
  1. If the char is `?`, emit `$99` (PRINT) and advance one (Req 3.8, 5.4).
  2. Else look up the bucket `KEYWORDS_BY_FIRST_CHAR.get(code)` and test entries **in byte order**, selecting the first keyword whose full spelling matches at this position (first-match = ROM behaviour, Req 3.1). Emit its byte and advance past the spelling. Because operators `+ - * / ^ > = <` are table keywords, they are matched here too (Req 3.7). On matching `DATA` ($83) switch to **data-tail**; on `REM` ($8F) switch to **rem-tail**.
  3. Else emit the char's ASCII byte and advance one (Req 3.7). On `"` ($22) switch to **in-quote**. Spaces emit `$20` and never allow a match to span them (Req 3.6).
- **in-quote** — copy each char verbatim as its ASCII byte, no matching; a second `"` returns to **normal**; if no closing quote, the quote runs to end of line (Req 3.2). `?` here stays `$3F` (Req 3.8/5.4).
- **data-tail** — copy chars verbatim as ASCII until a `:` _outside_ a nested quote or end of line; emit the `:` as `$3A` and return to **normal** (Req 3.3). A `"` inside the DATA tail toggles a local in-quote sub-state so a colon inside quotes does not end the tail. `?` stays `$3F`.
- **rem-tail** — copy every remaining char verbatim (quotes, colons, `?` all literal) to end of line; never leaves this state (Req 3.4, 3.8).

The keyword-then-identifier quirk (`FORT=` → `$81 $54 $B2`) falls out naturally: `FOR` matches first, then `T`, then `=` ($B2) (Req 3.5). `GO TO` → `$CB $20 $A4`because the space blocks a`GOTO`match (Req 3.6).`INPUT#`→`$84`and`GOTO`→`$89` because byte order puts the longer/earlier spelling first (Req 3.1).

**Source-offset tracking.** `crunch` can optionally emit, alongside bytes, a parallel array mapping each emitted byte to the source character index that produced it. The linter needs this map; it is exposed through an internal `crunchWithMap(text)` used by `lint.ts` (not part of the public barrel) so lint issues can report _source_ offsets.

### detokenize.ts

```ts
// Total: never throws for any Uint8Array (Req 4.6/4.7).
export function detokenize(body: Uint8Array): string
```

Single pass with a boolean `inQuote` starting false (Req 4.5):

- `$00` → stop, return text so far (Req 4.7).
- `$FF` → `PI_TEXT`, in or out of quotes (Req 4.2).
- In quote, any byte `$80`–`$FE` → `placeholder(byte)` (Req 4.6); otherwise a byte `$01`–`$7F` → its character (Req 4.3); `$22` toggles `inQuote` off.
- Out of quote: `$22` → `"` and toggle on; `$01`–`$7F` → its character (Req 4.3); `$80`–`$CB` → keyword text (Req 4.1); `$CC`–`$FE` → `placeholder(byte)` (Req 4.6).

Concatenate per-byte text in order with nothing inserted; empty body → `''` (Req 4.4). An odd number of `$22` leaves `inQuote` true to end of body (Req 4.5).

### prg.ts

```ts
export const LOAD_ADDRESS = 0x0801

export interface PrgLine {
  lineNo: number
  body: Uint8Array
}

export class PrgAssemblyError extends Error {
  readonly index: number // 0-based input line index
  readonly lineNo?: number
  readonly bodyOffset?: number // offset of first $00 for the $00-in-body case
  readonly kind: 'range' | 'nonincreasing' | 'nul-in-body' | 'overflow'
}

export function assemblePrg(lines: PrgLine[]): Uint8Array

export interface ParsedPrgLine {
  lineNo: number
  body: Uint8Array
}
export interface PrgParseWarning {
  kind: 'nonstandard-load-address' | 'link-mismatch'
  lineNo?: number
  stored?: number
  expected?: number
  loadAddress?: number
}
export interface PrgParseResult {
  loadAddress: number
  lines: ParsedPrgLine[]
  trailingBytes: number // unparsed bytes after $0000 link (Req 7.3)
  warnings: PrgParseWarning[]
}

export class PrgParseError extends Error {
  readonly offset: number // 0-based offset where reading stopped
  readonly kind:
    | 'short-image'
    | 'link-cutoff'
    | 'lineno-cutoff'
    | 'unterminated-body'
}

export function parsePrg(image: Uint8Array): PrgParseResult
```

**assemblePrg.** Validate first, emit second. Validation walks the lines once: each `lineNo` must be an integer in 0–63999 (`range`, Req 6.5), strictly greater than the previous (`nonincreasing`, Req 6.6), and each body free of `$00` (`nul-in-body`, Req 6.7). Then compute the total image length `2 + Σ(5 + Lj) + 2`; if the last byte lands above `$9FFF` (length > 38913) throw `overflow` (Req 6.9). Emit `$01 $08` (Req 6.1), then for each line a link pointer = that record's start + 5 + body length (Req 6.2), the line number LE, the body verbatim, and one `$00` (Req 6.3). Finish with `$00 $00` (Req 6.4). Zero lines → `$01 $08 $00 $00` (Req 6.8).

**parsePrg.** Read load address from bytes 0–1 (Req 7.1); if not `$0801`, record a `nonstandard-load-address` warning but keep parsing (Req 7.6). Walk records starting at offset 2, each continuing immediately after the previous `$00` (ignoring stored links for navigation, Req 7.2): read 2-byte link, 2-byte line number, body up to first `$00`, then the `$00`. A link of `$0000` stops parsing; count remaining bytes into `trailingBytes` (Req 7.3). Any truncation (image < 2 bytes, link or line number cut off, body with no terminator) throws `PrgParseError{kind, offset}` (Req 7.4). For each record, compare the stored link to the expected `(LOAD_ADDRESS + nextRecordOffset − 2) mod $10000`; mismatch adds a `link-mismatch` warning but does not stop parsing (Req 7.7). Returned line numbers are the stored 0–65535 values with no reordering or range checks (Req 7.5).

### lint.ts

```ts
export type LintSeverity = 'error' | 'warning'

export type LintCategory =
  | 'tokenize-failure' // error, Req 3 / 8.3
  | 'illegal-character' // error, Req 8.6
  | 'unbalanced-paren' // error, Req 8.5
  | 'invalid-variable-name' // error, Req 8.8 / 8.10
  | 'unterminated-quote' // warning, Req 8.4
  | 'empty-statement' // warning, Req 8.7

export interface LintIssue {
  severity: LintSeverity
  category: LintCategory
  message: string // non-empty
  offset: number // 0-based, 0..text.length
}

export function lint(text: string): LintIssue[]
export function lintOk(text: string): boolean // true iff zero error issues (Req 8.11)
```

`lint` is pure, allocates fresh output each call, mutates nothing, and returns deeply-equal results for equal input (Req 8.9). It runs a bounded set of single-pass scanners and concatenates their issues, then sorts by ascending `offset`, breaking ties by a fixed category order (documented constant: `illegal-character`, `tokenize-failure`, `unbalanced-paren`, `invalid-variable-name`, `unterminated-quote`, `empty-statement`) (Req 8.1).

Scanners and their order of logic:

1. **Illegal characters (Req 8.6):** any char outside MVP*Charset \_anywhere* (including inside quotes/DATA/REM) → one `illegal-character` error per char. If any are found, **suppress** the `tokenize-failure` issue (Req 8.6).
2. **Tokenize failure (Req 8.3):** only when all chars are MVP_Charset — run `crunch`; if it throws `CharsetError` (it should not here) or otherwise fails, add one `tokenize-failure` error at offset 0.
3. The remaining scanners run on the `crunchWithMap` output so each token byte knows its source offset, which lets them classify positions by tokenizer state (quote / DATA-tail / REM-tail / normal) exactly as the tokenizer saw them:
   - **Unterminated quote (Req 8.4):** odd count of `"` before any REM tail → one `unterminated-quote` warning at the last such `"`.
   - **Unbalanced parens (Req 8.5):** scan statements (split on `:` outside quote/REM), ignoring parens in quote/DATA/REM; one `unbalanced-paren` error per unmatched `)` or `(`.
   - **Empty statement (Req 8.7):** two colons separated only by spaces outside quote/REM → one `empty-statement` warning at the second colon.
   - **Invalid variable name (Req 8.8, 8.10):** using the token stream, flag a `$`/`%` not preceded (ignoring spaces) by a letter-led identifier (and not part of a keyword token such as `CHR$`), and a statement-leading variable whose following non-space token is neither `=` ($B2) nor `(`. The statement-leading variable name is the run of `Normal` letters and digits that begins the statement plus an optional `$`/`%`type suffix that may be separated from the run by`Normal`spaces (the C64 ignores spaces outside quotes), so`A $=1`, `A %=1`and`A $ =1`are clean while`AB 1=2`is still flagged at the`1`(only spaces before the suffix are accepted, nothing broader). This keeps the statement check consistent with Req 8.8, which already ignores spaces before a suffix.`SCORE=1`crunches to`SC`,`OR`,`E=1`, reported at offset 2 (Req 8.10).

Reusing the tokenizer pass plus a precomputed offset map keeps lint at a single crunch plus linear scans, meeting the 10,000 lines / 1000 ms budget (Req 8.12).

### listing.ts

```ts
export class ListingParserConfigError extends Error {
  readonly kind: 'empty-alphabet' | 'bad-code-length'
}

// Generic over code alphabet and code length so dialects can delegate (Req 9.3).
export function parseListingLine(
  raw: string,
  codeAlphabet: string,
  codeLength: number,
): ListingLine | null
```

Config validation first: empty `codeAlphabet` or `codeLength` not an integer in 1–8 throws `ListingParserConfigError` (Req 9.5). Then trim leading/trailing space/tab/CR/LF; reject (return `null`) if the trimmed line is empty, contains CR/LF, has fewer than two whitespace-separated tokens, a first token that is not 1–5 ASCII digits or whose value exceeds 63999, or a final token whose length ≠ `codeLength` or containing a char outside `codeAlphabet` (case-sensitive) (Req 9.2). Otherwise build a `ListingLine`: `lineNo` = first token's decimal value (leading zeros allowed), `code` = final token, `text` = the exact substring from the start of the second token through the end of the second-to-last token, interior spaces preserved verbatim; no `confidence` field (Req 9.1). Only the final token is ever the code, even if an earlier text token is also all-code-alphabet (Req 9.4).

### index.ts

Barrel that re-exports the public surface of all modules; it is the `@revenant/core` root entry point imported by later specs (Req 1.6).

## Data Models

- **TokenEntry** `{ byte: number; text: string }` — one Token_Table row (Req 2.1).
- **ListingLine / Candidate / LineStatus / LineResult / DialectPlugin** — Req 1 shared types (above).
- **PrgLine** `{ lineNo: number; body: Uint8Array }` — assembler input.
- **ParsedPrgLine** `{ lineNo: number; body: Uint8Array }` — parser output line.
- **PRG image layout** (bytes): `[$01 $08]` load address, then per line `[linkLo linkHi][lineNoLo lineNoHi][body…][$00]`, then `[$00 $00]` terminator (Req 6, 11).
- **LintIssue** `{ severity, category, message, offset }` (Req 8.1).
- **Error classes**: `CharsetError`, `PrgAssemblyError`, `PrgParseError`, `ListingParserConfigError` with the structured fields listed per module above.

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

The acceptance-criteria testability prework is recorded in context via the `prework` tool. The properties below are the consolidated, non-redundant result. Unless a requirement states otherwise, each property-based test runs a minimum of 100 iterations; Req 10.5 mandates ≥1000 for the tokenizer round-trip properties, and Req 12.1 caps petcat parity at ≤25 runs.

**Shared generators.**

- `mvpChar` — a char in `$20`–`$5F`.
- `mvpString` — 0–80 `mvpChar`s.
- `keywordText` — a Token_Table spelling (excluding `PI_TEXT`).
- `safeLine` — 0–80 chars built by concatenating `keywordText`, single `mvpChar`s other than `"`, and balanced `Quoted_Text` segments, with an unterminated quote allowed only as the final segment, and `?` emitted only inside quotes (the Req 10.5 generator for criteria 10.1/10.3).
- `printLine` — like `safeLine` but emits no `"` and no `DATA`/`REM` substring, with `?` allowed anywhere (the Req 10.5 generator for criterion 10.2).
- `prgLines` — 0–100 `PrgLine`s with strictly increasing `lineNo` in 0–63999 and bodies of 0–255 bytes containing no `$00` (Req 11.1).

### Property 1: Tokenizer round trip preserves the source line

For all `safeLine` inputs, `detokenize(crunch(line))` equals `line` character for character, including every space inside and outside quotes.
**Validates: Requirements 10.1** (generator per 10.5, ≥1000 runs)

### Property 2: `?`→PRINT round trip

For all `printLine` inputs, `detokenize(crunch(line))` equals `line` with every `?` replaced by `PRINT` and all other characters unchanged and in order.
**Validates: Requirements 10.2** (generator per 10.5, ≥1000 runs)

### Property 3: Crunch idempotence

For all `safeLine` inputs, `crunch(detokenize(crunch(line)))` equals `crunch(line)` byte for byte.
**Validates: Requirements 10.3** (generator per 10.5, ≥1000 runs)

### Property 4: Keyword table bijection

For all Token_Table entries, the keyword spelling alone crunches to exactly its single byte, and that byte detokenizes back to the identical spelling.
**Validates: Requirements 2.5, 4.1** (generator: each of the 76 entries)

### Property 5: Quote / REM / DATA tails are copied verbatim

For all `mvpString` payloads with no embedded closing delimiter: (a) `crunch('"' + payload + '"')` contains the payload's ASCII bytes unchanged between the two `$22`; (b) `crunch('REM ' + payload)` emits `$8F $20` then the payload's bytes verbatim (quotes, colons, `?` literal); (c) `crunch('DATA ' + payloadNoColon)` emits `$83 $20` then the payload's bytes verbatim, no keyword matching inside.
**Validates: Requirements 3.2, 3.3, 3.4, 3.8**

### Property 6: Charset rejection is precise

For all strings containing at least one non-MVP*Charset character, `crunch` throws `CharsetError` whose `offset`/`codePoint` identify the \_first* offending character, and emits no bytes. For all all-MVP_Charset strings, `crunch` does not throw a `CharsetError`.
**Validates: Requirements 5.2, 5.3**

### Property 7: Detokenizer totality

For all `Uint8Array` inputs (arbitrary bytes `$00`–`$FF`, length 0–255), `detokenize` returns a string and never throws; it stops at the first `$00` and renders bytes `$CC`–`$FE` (outside quotes) and `$80`–`$FE` (inside quotes) as `{$XX}` placeholders.
**Validates: Requirements 4.6, 4.7**

### Property 8: PRG round trip preserves line count, numbers, and order

For all `prgLines`, parsing `assemblePrg(lines)` succeeds and returns the same number of lines with the same line numbers in the same order.
**Validates: Requirements 11.1**

### Property 9: PRG round trip preserves bodies

For all `prgLines`, each parsed body equals the input body at the same position in length and content.
**Validates: Requirements 11.2**

### Property 10: Link-pointer formula

For all `prgLines` with n ≥ 1, the k-th link pointer written by `assemblePrg` equals `$0801 + Σ(j=1..k)(5 + Lj)`; the n-th equals the address of the terminating `$0000` link.
**Validates: Requirements 11.3**

### Property 11: Image-length formula

For all `prgLines` (n = 0–100), `assemblePrg` produces an image exactly `2 + Σ(5 + Lj) + 2` bytes long ending in `$00 $00`.
**Validates: Requirements 11.4, 6.4, 6.8**

### Property 12: Byte-level re-assembly identity

For all well-formed PRG images (built by assembling `prgLines`), `assemblePrg(parsePrg(image).lines…)` reproduces the original image byte for byte.
**Validates: Requirements 11.5**

### Property 13: Assembler rejection properties

For all line collections with (a) a non-integer or out-of-range line number, (b) a line number ≤ its predecessor, or (c) a body containing `$00`, `assemblePrg` throws `PrgAssemblyError` of the matching `kind` with the correct `index`/`lineNo`/`bodyOffset`, and returns no image.
**Validates: Requirements 6.5, 6.6, 6.7**

### Property 14: Parser truncation errors

For all well-formed images truncated at an arbitrary length before their `$0000` link, `parsePrg` throws `PrgParseError` naming the truncation `kind` and the `offset` where reading stopped, and returns no lines.
**Validates: Requirements 7.4**

### Property 15: Lint purity and determinism

For all `mvpString` inputs, two successive `lint(text)` calls return deeply-equal arrays, the input string is unchanged, and no state leaks between calls.
**Validates: Requirements 8.9**

### Property 16: Lint produces no false positives on well-formed lines

For all `safeLine` inputs that the tokenizer accepts and that contain none of the defect conditions (balanced parens, even quote count before any REM, no doubled colons, valid variable usage), `lint` returns an empty list.
**Validates: Requirements 8.2**

### Property 17: Lint detects unbalanced parentheses

For all statements built with a known imbalance of `(` vs `)` outside quote/DATA/REM, `lint` returns exactly one `unbalanced-paren` error per unmatched parenthesis, each at its offset.
**Validates: Requirements 8.5**

### Property 18: Lint detects illegal characters

For all strings with k characters outside MVP_Charset placed at known offsets (including inside quotes/DATA/REM), `lint` returns exactly k `illegal-character` errors at those offsets and no `tokenize-failure` issue.
**Validates: Requirements 8.6**

### Property 19: lintOk iff no error issues

For all `mvpString` inputs, `lintOk(text)` is true if and only if `lint(text)` contains zero issues of severity `error`.
**Validates: Requirements 8.11**

### Property 20: Listing-parser round trip

For all `ListingLine`s with a `code` of the chosen length over the chosen alphabet and `text` with no leading/trailing or doubled whitespace, formatting `` `${lineNo} ${text} ${code}` `` and parsing it back yields a `ListingLine` with equal `lineNo`, `text`, and `code`.
**Validates: Requirements 9.1**

### Property 21: Listing-parser final-token rule

For all raw lines whose text portion ends in a token that is itself all code-alphabet characters, `parseListingLine` assigns only the _final_ token to `code` and every earlier token after the line number to `text` (e.g. `10 GOTO AB CD` → text `GOTO AB`, code `CD`).
**Validates: Requirements 9.4**

### Property 22: Petcat parity (differential)

When `petcat` is available, for batches of 1–100 lines with unique strictly-ascending line numbers in 0–63999 and 1–80 MVP_Charset chars each, the bytes produced by `crunch` per line equal the body bytes `petcat -w2` produces for the same line (compared via `parsePrg` on petcat's PRG); line count and line numbers also match. Load address and full image bytes are not required to match, but when petcat's load address is `$0801`, link pointers must match the assembler's image for the same batch. The only input patterns removed from the generator are the three declared in the named exclusion list (Req 12.7): two petcat divergences from the C64 ROM (`print-question-mark`, Req 3.8; `quoted-colon-in-data`, Req 3.3) and one line-framing rule (`leading-spaces`, Req 3.6 and 9.1) on which petcat and the ROM agree. All three are confirmed separately on the ROM (Req 12.8).
**Validates: Requirements 12.1, 12.2, 12.6, 12.7** (fast-check, ≤25 runs)

## Error Handling

- **CharsetError** (`crunch`): first offending `offset` and `codePoint`; no bytes produced (Req 5.3).
- **PrgAssemblyError** (`assemblePrg`): `kind` ∈ {range, nonincreasing, nul-in-body, overflow}, with `index`, `lineNo`, and `bodyOffset` as applicable; no image produced (Req 6.5–6.7, 6.9).
- **PrgParseError** (`parsePrg`): `kind` ∈ {short-image, link-cutoff, lineno-cutoff, unterminated-body} and `offset` where reading stopped; no lines produced (Req 7.4).
- **PrgParseResult.warnings** (`parsePrg`, non-fatal): `nonstandard-load-address` (Req 7.6) and `link-mismatch` per record with `stored`/`expected`/`lineNo` (Req 7.7); parsing continues.
- **ListingParserConfigError** (`parseListingLine`): bad alphabet/length config (Req 9.5). Ordinary rejection returns `null` (Req 9.2), not an error.
- **detokenize** and **lint** never throw (Req 4.6/4.7, 8.1); malformed bytes become placeholders, malformed source becomes lint issues.

All error objects are plain data carriers: no I/O, no logging, deterministic fields. This keeps the whole library pure and safe to call from property tests and hot loops.

## Testing Strategy

Tooling: Vitest (non-watch via `--run` / the package `test` script) and fast-check, both dev dependencies of `@revenant/core` (Req 13.3/13.4). Property tests use ≥100 runs except where a requirement sets a different bound (Property 1–3: ≥1000 per Req 10.5; Property 22: ≤25 per Req 12.1). Each property test is tagged with a comment `Feature: basic-core, Property {n}: {statement}` and references the design property and the requirement criteria it validates.

**Property-based tests.** Properties 1–22 above, one fast-check test each.

**Unit (example) tests** — one per concrete example in the requirements, asserting exact bytes/results:

- Tokenizer: `INPUT#` → `$84`; `INPUT A` → `$85 …`; `GOTO10` → `$89 $31 $30`; `GO TO` → `$CB $20 $A4`; `FORT=` → `$81 $54 $B2`; `A=B+1` → `$41 $B2 $42 $AA $31`; `"FOR"` → `$22 $46 $4F $52 $22`; `DATA PRINT:PRINT` → `$83 $20 $50 $52 $49 $4E $54 $3A $99`; `REM "A":PRINT` → `$8F $20 $22 $41 $22 $3A $50 $52 $49 $4E $54`; `?"HI"` equals `PRINT"HI"`; `"?"`, `REM ?`, `DATA ?` keep `?` as `$3F` (Req 3, 5.4).
- Detokenizer: `$99`→`PRINT`, `$A4`→`TO`, `$FF`→`π`, `$CC`→`{$CC}`; stop at `$00`; odd-quote stays in-quote (Req 4).
- PRG: empty program → `$01 $08 $00 $00` (Req 6.8); a one-line and a two-line image with hand-checked link pointers and terminator; overflow rejection; `$00`-in-body rejection; parser truncation cases; non-standard load address warning; link-mismatch warning (Req 6, 7).
- `?#1` regression: `crunch('?#1')` → `$99 $23 $31`, while `crunch('PRINT#1')` → `$98 $31`; and `crunch(detokenize(crunch('?#1')))` differs from `crunch('?#1')`, documenting that byte idempotence does not hold for a crunched `?` (Req 10.4).
- Lint: `SCORE=1` → one `invalid-variable-name` error at offset 2 (Req 8.10); empty string and leading/trailing colon → empty list (Req 8.2); unterminated quote → one `warning` (Req 8.4); doubled colon → one `empty-statement` warning (Req 8.7); `A$%`, `12$`, `PRINT$` → `invalid-variable-name` errors (Req 8.8).
- Listing: `10 GOTO AB CD` → text `GOTO AB`, code `CD`; `10 AB` → empty text, code `AB`; `10 PRINT AB X1` → `null`; `00010 …` → `lineNo` 10; config errors for empty alphabet / bad length (Req 9).

**Performance test** (Req 8.12): lint 10,000 distinct 80-char MVP_Charset lines and assert total wall time < 1000 ms, single-threaded, on CI.

**Differential petcat parity test** — `packages/core/test/properties/p22-petcat-parity.test.ts`:

- Detect `petcat` with a PATH lookup; wrap the suite in `describe.skipIf(!petcatFound)` / `it.skip` reporting **"petcat not found"** so Vitest marks it skipped, not failed (Req 12.3).
- Generate a batch into a temp dir, write the listing with keywords/letters case-converted so `petcat -w2` emits letter bytes `$41`–`$5A` matching the Tokenizer (the Tokenizer receives the original uppercase text), invoke exactly one `petcat -w2 -o <out.prg> -- <in.lst>` per batch, parse the PRG with `parsePrg`, and compare per line (Req 12.1, 12.2, 12.4).
- Fail (not skip) on non-zero exit, >10 s runtime, or missing output PRG, reporting exit status/timeout and petcat stderr (Req 12.5). On a `$0801` load address, also compare link pointers against the assembler's image (Req 12.6).
- The generator must avoid any substring petcat interprets as a `{...}` escape or tokenizes differently; the exact flags, case rule, and excluded sequences are verified during implementation and recorded in `docs/decisions.md` (Req 12.4).
- **Explicit exclusion list (Req 12.7).** Three excluded patterns are declared in one named top-level list in `p22-petcat-parity.test.ts`, each entry `{ id, reason }` citing its requirement clauses. Two are petcat divergences from the ROM, where the Tokenizer matches the ROM: `print-question-mark` (petcat never crunches `?` to PRINT outside Quoted_Text/DATA/REM, Req 3.8) and `quoted-colon-in-data` (petcat ends a DATA_Tail at a colon inside quotes, Req 3.3). The third, `leading-spaces`, is a line-framing rule on which petcat and the ROM agree: both discard spaces between the line number and the text, and `parseListingLine` does the same (Req 3.6, 9.1). The parity test gives `crunch` the text after the line number, so the generator must not produce leading spaces; `crunch` itself is unchanged and still copies any spaces it is given. The generator applies exclusions only through this list (the leading-space trim and `withoutExcludedPatterns`), and the file header comment and failure messages reference it, so the parity gap is visible rather than silent.
- **ROM confirmation of the exclusions (Req 12.8).** Each excluded pattern is confirmed once against the real C64 ROM in VICE's `x64sc` and the evidence recorded in `docs/decisions.md`. For the two petcat divergences the ROM bytes are compared with `crunch` of the line text. For `leading-spaces` they are compared with `crunch` of the framed text, the text after the line number with the framing spaces removed as `parseListingLine` does (Req 9.1). Observed on x64sc, VICE 3.10, stock ROMs: typing `10  PRINT` stores body `$99` and `20   A=1` stores `$41 $B2 $31`, while `crunch('  PRINT')` gives `$20 $20 $99`; so the ROM line-entry routine discards the spaces before crunching, as petcat does, and the ROM bytes equal `crunch` of the parsed text. `?` → PRINT and the quoted colon in DATA matched the Tokenizer on the ROM; petcat is the tool that differs there. The harness is `packages/core/test/helpers/x64sc.ts`, used by the optional test `packages/core/test/x64sc.rom-divergences.test.ts`, which skips when `x64sc` is not on PATH so CI needs no VICE. VICE 3.10 note: when stdout is not a TTY, `x64sc` must be given `+logcolorize`, otherwise it segfaults in `log_archdep`. The practical approach is to drive a headless, warp-speed run that types the line and `LIST`, e.g. `x64sc -default -warp -keybuf "<lines>\nLIST\n"`, then read back the two pieces of evidence: the tokenized bytes in BASIC memory from `$0801` (via the remote monitor — `-remotemonitor` / `-moncommands` with `m 0801 <end>`, or a `bsave`/`save` of the program area) and the `LIST` output from screen RAM at `$0400` (or `-exitscreenshot`). For each case record the input, the emulator bytes, the Tokenizer bytes, the `LIST` text, the VICE version and how the run was automated. Final mechanics are left to the implementer; the required evidence is the input, both byte sequences, the LIST output and the VICE version. This is a one-time recorded check and is not a CI test (CI need not have VICE); the optional skip-if-`x64sc`-absent test above, like the petcat parity test, is how the check is automated. If the ROM disagrees with the Tokenizer on any case, stop and report rather than changing the Tokenizer.

**Why PBT applies here.** The core operations are pure functions over large input spaces (strings, byte arrays) with strong universal properties — round trips (tokenize/detokenize, assemble/parse, format/parse), bijections (token table), totality (detokenizer), and idempotence (crunch). These are exactly the cases property-based testing covers best, so the primary verification is property tests, with example tests pinning the documented ROM quirks and a differential test giving an independent oracle.

### Package scaffolding (Req 13)

The suite assumes the workspace scaffolding of Req 13: a pnpm 10 / Node 24 workspace root (`pnpm-workspace.yaml` with `packages/*`, `apps/*`, `tools/*`; strict TS base config; `.gitignore` with `local/` and `node_modules/` and never `.kiro`), and `packages/core` as an ESM `@revenant/core` package with `test` and `typecheck` scripts, a `tsconfig.json` extending the base (strict on), and a Vitest config. `pnpm --filter @revenant/core test` runs the suite once in non-watch mode; `pnpm test` / `pnpm typecheck` from the root fan out to every package. Existing root files are preserved and only missing entries added (Req 13.5).

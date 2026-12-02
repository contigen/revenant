# Design Document

## Overview

`typesetter-corpus` delivers the engine behind App B (the Typesetter) and the project's own demo listing. It turns a BASIC program file plus a dialect id into a printable type-in listing page, as deterministic HTML and PDF, with the dialect's checksum code in a column of its own. It also authors `corpus/game.bas`, generates the corpus page and its ground-truth JSON with the same command, and checks the program against the checksum, the genuine Proofreader (when present), `petcat` and a headless `x64sc` boot.

The work has four parts plus their verification:

1. **Typesetter_Engine** (`@revenant/typesetter` at `packages/typesetter`) — a pure library: parse and print program files, validate them, lay out pages, render HTML, render PDF (via `pdf-lib`), and render the truth JSON. No file or network I/O.
2. **Typeset_Command and CLI_Dispatcher** (`apps/typesetter` and `apps/cli`) — the `typeset` subcommand and the `pnpm revenant <command>` router. Thin I/O shells over the engine, run directly by Node's type stripping.
3. **Corpus** — `corpus/game.bas` (our own program), the generated `corpus/page.html`, `corpus/page.pdf` and `corpus/truth.json`, and the checks (checksum, oracle, petcat, boot).
4. **Human stop H2 and `docs/HUMAN_TODO.md`** — the single human gate and the list of human-only tasks.

Two constraints shape the design. First, **structure**: `.kiro/steering/structure.md` says engine logic lives in `packages/*` and apps only import it, so all layout and rendering is in `@revenant/typesetter` and the apps hold only argument handling and I/O. Second, **determinism**: the same program and title must always produce byte-identical files, so freshness can be checked and diffs are meaningful. Both the HTML and the PDF are built to be reproducible, and a test regenerates the committed corpus files and compares bytes.

A third, standing constraint is **legal hygiene**: `corpus/` holds only our own program and the files generated from it; no magazine or Proofreader text appears in the corpus, the tests or the docs; the Proofreader is reached only through the oracle's git-ignored `local/proofreader.bas`.

## Research and decisions

### Package split: engine vs app vs dispatcher

**Decision.** Three packages: `@revenant/typesetter` (`packages/typesetter`, engine), `@revenant/typesetter-app` (`apps/typesetter`, the `typeset` command), and `@revenant/cli` (`apps/cli`, the `pnpm revenant` router).

- `structure.md` is explicit that engine logic lives in `packages/*` and that apps import it without reimplementing it. The pure layout, validation and rendering therefore belong in a package, not an app. `product.md` names `apps/typesetter` as App B, so the command module sits there; the React UI arrives in the later `apps` spec, and `apps/typesetter` holds only the CLI command until then (Req 1.2, 1.8).
- The dispatcher is its own package (`apps/cli`, assumption T4) because `pnpm revenant` will route to more than one app: the handoff later adds `pnpm revenant repair <image>`, owned by App A. Keeping the router separate from App B avoids App B depending on App A. The router depends only on each command module it dispatches to.

Trade-off: three small packages rather than one. The split matches the steering rule and the planned second command, and each package stays tiny.

### Running without a build step, and the import-extension change

The listing guard already runs as `node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts`, and its `tsconfig.json` sets `allowImportingTsExtensions` and `erasableSyntaxOnly`. The new CLI follows the same pattern (Req 2).

Node's type stripping does not rewrite import specifiers: a relative import must name the file it resolves to, including the `.ts` extension. The existing `@revenant/core` and `@revenant/dialects` `src/` trees import without an extension (for example `from './tokens'`), so Node cannot load them directly. Verified on Node 24.2.0:

```text
import('@revenant/core')
→ ERR_MODULE_NOT_FOUND: Cannot find module '…/packages/core/src/tokens'
    imported from …/packages/core/src/index.ts
```

**Decision.** Add explicit `.ts` extensions to every relative import and re-export specifier in the `src/` trees of `@revenant/core` and `@revenant/dialects`, and write the new packages the same way (Req 2.2). This is a mechanical change; `allowImportingTsExtensions` is already on in those packages' `tsconfig.json`, `verbatimModuleSyntax` keeps import forms intact, and Vitest, `tsc` and ESLint all accept `.ts` specifiers, so the existing tests, type checks and lint keep passing (Req 2.5). The change is confined to `src/` import lines; the dialect's `compute-c64-proofreader-2/` subtree (reached from `src/index.ts`) is included.

`erasableSyntaxOnly` in each new package's `tsconfig.json` keeps enums, parameter properties and namespaces out of the loaded files (Req 2.3). The engine uses none of these.

### PDF library: pdf-lib, standard Courier, determinism (VERIFY — verified)

**Decision.** Render the PDF with `pdf-lib`, using the PDF standard-14 font Courier, embedding no font program.

Verified in a scratch project (`npm i pdf-lib@1.17.1 pdfjs-dist`), results recorded here and to be re-recorded in `docs/decisions.md` during implementation:

- **Licence.** `pdf-lib@1.17.1` is MIT. Its runtime dependencies: `@pdf-lib/standard-fonts` MIT, `@pdf-lib/upng` MIT, `pako` "(MIT AND Zlib)", `tslib` 0BSD. All are permissive and compatible with Revenant's MIT (Req 8.5, 1.9). Content was rephrased for compliance with licensing restrictions; see the [pdf-lib repository](https://github.com/Hopding/pdf-lib).
- **Standard font.** `doc.embedFont(StandardFonts.Courier)` produces a `/BaseFont /Courier` with `/Encoding /WinAnsiEncoding` and no `FontFile` in the output (checked by scanning the saved bytes). Nothing is embedded (Req 8.2). Courier's advance is a constant 600/1000 em, i.e. 6 pt at 10 pt, matching the monospace grid.
- **Determinism.** By default `PDFDocument.save` writes a new `/CreationDate`, `/ModDate`, `/Producer` and a random `/ID`, so two renders differ. Passing `PDFDocument.create({ updateMetadata: false })` suppresses the dates and producer; the probe output contained no `/ID`, no `Producer` and no `CreationDate`, and two renders 1.1 s apart were byte-identical (`Buffer.compare === 0`). The engine will additionally set empty title/author/subject/keywords and call `save({ useObjectStreams: false })` for a stable, inspectable byte layout. The implementation re-verifies byte-identity in a test (Req 9.1, 9.2). This matches the maintainer's guidance that `updateMetadata: false` disables the changing metadata ([pdf-lib issue #537](https://github.com/Hopding/pdf-lib/issues/537); rephrased for compliance).

### PDF text extraction for the round trip: pdfjs-dist (VERIFY — verified)

**Decision.** Reconstruct the PDF's text for the round-trip property with `pdfjs-dist` (Apache-2.0, compatible with MIT; Node ≥ 24 supported).

Because the engine draws each Row as exactly two text runs at known x positions (the Typed_Line at the Program_Column's left edge, the code at the Code_Column's left edge), the page's text can be rebuilt without interpreting glyph spacing. Verified with the scratch PDF: `getTextContent()` on a page returns items with their `str` and transform; grouping items by rounded y (the baseline) and sorting by x, then concatenating, reproduces each drawn run. The probe returned, among others, `["10 PRINT \"A", x=50]`, `["B\"", x=136]`, `["KM", x=500]` on one baseline and `["20 DATA 0,1,5,8", x=50]`, `["XS", x=500]` on the next — pdfjs splits a run at the double space but the concatenation in x order restores the drawn strings.

So the PDF round trip (Req 8.4) reconstructs, per page and per baseline from top to bottom, the two runs of each Row: the left run (x at the Program_Column edge) is the Typed_Line, the right run (x at the Code_Column edge) is the code. The test asserts these equal the Row's Typed_Line and code. Trailing spaces inside a single drawn run are not recoverable from PDF text, so the left run is compared after trimming its right edge to the Typed_Line (which has no trailing space); the exact-spacing guarantee is carried by the HTML round trip and by the Page_Text self-check in layout (Req 6.9). The `standardFontDataUrl` warning pdfjs prints for standard fonts is harmless for text extraction and is silenced in the test setup.

### HTML text extraction: parse5

**Decision.** Parse the HTML round trip with `parse5` (MIT, one dependency `entities` MIT). The engine marks each Row's two columns and each furniture line with a stable `data-cell` attribute, so the test reads the DOM, collects the cells of each line in document order, and rebuilds the Page_Text (Req 7.5). Using a real parser, not a regex, keeps the test honest about escaping (Req 7.3).

### Page geometry and OCR (Req 6.10)

A4 portrait, 595.28 pt × 841.89 pt. Courier 10 pt, 6 pt advance, 16 pt line pitch. Columns, in character cells: Program_Column 79, Code_Gap 6, Code_Column 2 (the dialect's `CODE_LENGTH`), total 87 cells. 87 × 6 pt = 522 pt. Left margin 36.64 pt centres the 522 pt block (right margin the same). Rows per page 40; 40 × 16 pt = 640 pt. Top margin 72 pt; header baseline at the top, then a 16 pt gap, then rows, then the footer; the block fits inside the height with margin to spare. The HTML uses the same grid in CSS `ch`/`pt` units with `@page { size: A4 }`.

Choices made for OCR:

- **Monospace, high contrast.** Courier (PDF) and a monospace system stack (HTML), pure black on white, so each glyph sits on a fixed pitch and a character segmenter has an easy grid (Req 6.5).
- **Generous spacing.** 16 pt pitch for 10 pt text leaves clear white between rows, so lines do not touch when the page is photographed at an angle.
- **A plain gap, no leaders.** The Code_Gap is blank: no dot leaders, rule or box that OCR might read as characters or that would merge the two columns (Req 6.6). The wide, empty gap lets OCR split the program text from the code by the run of spaces alone.
- **Code in its own column.** The code is never adjacent to the program text and is never typed, so a reader cannot type it by mistake and OCR can treat the columns independently (Req 6.4).

### Dialect registry

`@revenant/dialects` gains a `DIALECTS` read-only array and `findDialect(id)` (Req 3). The Typeset_Command maps `--dialect` to a plugin through `findDialect`; an unknown id is a usage error (exit 2).

### Boot smoke test timing (Req 14.2)

The test reads the C64 software jiffy clock at `$A0`–`$A2` (three bytes, high byte first) right after typing `RUN`, then polls the screen until the title text appears, and asserts fewer than 600 jiffies (10 emulated seconds, the clock ticks at 60 Hz) have elapsed. Emulated time, not wall-clock, is the measure, so a slow host does not cause a flake; the session's wall-clock timeout is only a hang guard (Req 14.4). The test lives in the app tree and uses `X64scSession` from the oracle; no new emulator API is added (Req 14.6).

## Architecture

```mermaid
flowchart LR
  subgraph core["@revenant/core (existing)"]
    capi["crunch, detokenize,\nparseListingLine, lint,\nassemblePrg, DialectPlugin"]
  end
  subgraph dialects["@revenant/dialects (existing + registry)"]
    reg["DIALECTS, findDialect"]
    plugin["computeC64Proofreader2"]
  end
  subgraph ts["@revenant/typesetter (new engine, packages/typesetter)"]
    parse["program.ts\nparseProgram / formatProgram"]
    layout["layout.ts\nlayout(), pageText()"]
    html["html.ts"]
    pdf["pdf.ts (pdf-lib)"]
    truth["truth.ts"]
  end
  subgraph app["@revenant/typesetter-app (apps/typesetter)"]
    cmd["cli/typeset.ts\nTypeset_Command"]
  end
  subgraph cli["@revenant/cli (apps/cli)"]
    disp["dispatch.ts + main.ts\nCLI_Dispatcher"]
  end
  capi --> parse
  capi --> layout
  reg --> cmd
  plugin --> reg
  layout --> html
  layout --> pdf
  layout --> truth
  parse --> layout
  ts --> cmd
  cmd --> disp
  oracle["@revenant/oracle (tools/oracle)\nX64scSession, runOracle"] -. tests only .-> app
```

Dependency direction: the engine depends on `@revenant/core` and, for the registry type, `@revenant/dialects`; it does not depend on any app or on the oracle. The app depends on the engine and the registry; the dispatcher depends on the app. The oracle is a dev-time dependency of the app's test tree only.

## Components and Interfaces

### packages/typesetter/src/program.ts

```ts
import {
  crunch,
  detokenize,
  MVP_CHARSET_MIN,
  MVP_CHARSET_MAX,
} from '@revenant/core'

export interface ProgramLine {
  readonly lineNo: number
  readonly text: string
}

export type TypesetInputErrorKind =
  | 'empty-program'
  | 'charset'
  | 'syntax'
  | 'empty-text'
  | 'line-number-range'
  | 'line-order'
  | 'leading-space'
  | 'leading-digit'
  | 'trailing-space'
  | 'too-long'
  | 'not-canonical'

export class TypesetInputError extends Error {
  readonly kind: TypesetInputErrorKind
  readonly sourceLine: number // 1-based line in the Program_File
  readonly lineNo?: number // BASIC line number, when known
  readonly column?: number // 1-based column (charset)
  readonly codePoint?: number // offending code point (charset)
}

/** The longest Typed_Line the C64 screen editor accepts. */
export const TYPED_LIMIT = 79

/** Parse a Program_File (Latin-1 decoded) into Program_Lines (Req 4). */
export function parseProgram(source: string): ProgramLine[]

/** True when detokenize(crunch(text)) === text (Req 4.9, Listing_Canonical). */
export function isListingCanonical(text: string): boolean

/** The Typed_Line for a line: `${lineNo}` or `${lineNo} ${text}` (Req 5). */
export function typedLine(line: ProgramLine): string

/** Write each Program_Line as its Typed_Line plus one LF (Req 5.1). */
export function formatProgram(lines: readonly ProgramLine[]): string
```

`parseProgram` splits on `\r?\n`, drops at most one trailing empty element (the final terminator), then checks each line in the fixed order of Req 4.11, throwing at the first offender. It validates with core's `MVP_CHARSET_MIN`/`MAX` and reuses the same canonical rule the oracle relies on.

### packages/typesetter/src/layout.ts

```ts
import type { DialectPlugin } from '@revenant/core'
import type { ProgramLine } from './program.ts'

export const PROGRAM_COLUMN = 79
export const CODE_GAP = 6
export const ROWS_PER_PAGE = 40

export interface Row {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}
export interface Page {
  readonly rows: readonly Row[]
  readonly header: string
  readonly footer: string
}
export interface PageLayout {
  readonly title: string
  readonly dialectId: string
  readonly codeLength: number
  readonly pages: readonly Page[]
}

export type TypesetOptionsErrorKind = 'title' | 'dialect-id'
export class TypesetOptionsError extends Error {
  readonly kind: TypesetOptionsErrorKind
}

/**
 * Build the Page_Layout (Req 6). Validates the title (Req 6.7) and the header
 * fit (Req 6.8); computes each Row's code with dialect.checksum; paginates at
 * ROWS_PER_PAGE; self-checks every Row line against dialect.parseListingLine
 * and throws if any disagrees (Req 6.9).
 */
export function layout(
  lines: readonly ProgramLine[],
  dialect: DialectPlugin,
  codeLength: number,
  title: string,
): PageLayout

/** The Page_Text: string[][], one inner array per page (Glossary, Req 15.1). */
export function pageText(page: PageLayout): string[][]
```

The code length is read once from `dialect.checksum(0, '')`'s length at layout time and passed down, so the layout stays dialect-agnostic (the Proofreader's is 2). `pageText` builds each Row line as `typedLine` right-padded with spaces to `PROGRAM_COLUMN`, then `CODE_GAP` spaces, then the code; the header as the title right-padded to `(PROGRAM_COLUMN + CODE_GAP + codeLength) − label.length` followed by `CODES: <id>`; the footer as `PAGE <i> OF <n>`.

### packages/typesetter/src/html.ts

```ts
import type { PageLayout } from './layout.ts'
/** Render a complete, self-contained, deterministic HTML document (Req 7, 9). */
export function renderHtml(page: PageLayout): string
```

Each Row is a `<div class="row">` with a `<span class="prog" data-cell="prog">` (the Typed_Line in a `white-space: pre` span) and a `<span class="code" data-cell="code">`; furniture lines carry `data-cell="header"`/`"footer"`. Text is HTML-escaped (Req 7.3). The `<style>` block sets A4 `@page`, a monospace stack, 10 pt/16 pt, black on white, and `break-after: page` on every page section but the last. No script, font, image or external URL.

### packages/typesetter/src/pdf.ts

```ts
import type { PageLayout } from './layout.ts'
/** Render the PDF bytes with pdf-lib, standard Courier, deterministic (Req 8, 9). */
export async function renderPdf(page: PageLayout): Promise<Uint8Array>
```

Creates the document with `updateMetadata: false`, embeds `StandardFonts.Courier`, clears the info fields, draws per page the header, each Row's two runs at the Program_Column and Code_Column x offsets, and the footer, and returns `save({ useObjectStreams: false })`.

### packages/typesetter/src/truth.ts

```ts
import type { PageLayout } from './layout.ts'
export interface TruthFile {
  readonly schemaVersion: 1
  readonly program: string
  readonly dialect: string
  readonly lines: ReadonlyArray<{
    readonly lineNo: number
    readonly text: string
    readonly code: string
    readonly page: number
    readonly row: number
  }>
  readonly provenance: {
    readonly source: string
    readonly sha256: string
    readonly generator: string
    readonly layout: string
    readonly codes: string
  }
}
/** Build the Truth_File model from a layout and the source bytes (Req 10). */
export function buildTruth(
  page: PageLayout,
  sourceBaseName: string,
  sourceSha256: string,
): TruthFile
/** Serialise with fixed key order, two-space indent and a final LF (Req 10.3). */
export function renderTruth(truth: TruthFile): string
```

### packages/typesetter/src/index.ts (barrel)

Re-exports the public functions and types of the four modules above, each imported with an explicit `.ts` path (Req 2.2).

### packages/dialects/src/index.ts (registry additions)

```ts
import type { DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '../compute-c64-proofreader-2/index.ts'
export { computeC64Proofreader2 } from '../compute-c64-proofreader-2/index.ts'
export const DIALECTS: readonly DialectPlugin[] = [computeC64Proofreader2]
export function findDialect(id: string): DialectPlugin | undefined {
  return DIALECTS.find(d => d.id === id)
}
```

### apps/typesetter/src/cli/typeset.ts (Typeset_Command)

```ts
export interface CliIo {
  readonly argv: readonly string[]
  readFile(path: string): Uint8Array
  mkdirp(path: string): void
  writeFile(path: string, data: Uint8Array | string): void
  out(line: string): void
  err(line: string): void
}
/** Run the typeset command; return the process exit code (Req 11). */
export async function runTypeset(io: CliIo): Promise<number>
```

`runTypeset` parses the arguments (no external parser: a small reader over `io.argv`), resolves the dialect through `findDialect`, reads the input bytes and decodes Latin-1, calls `parseProgram`, `layout`, `renderHtml`, `renderPdf` and optionally `buildTruth`/`renderTruth`, then writes the files. It maps error types to exit codes (2 usage, 1 invalid program, 3 I/O, and it throws to the dispatcher for 4). It computes outputs fully before writing anything, so a validation failure writes nothing (Req 11.10).

### apps/cli/src/dispatch.ts and main.ts (CLI_Dispatcher)

```ts
// dispatch.ts — no side effects on import
export interface Command {
  run(io: CliIo): Promise<number>
  summary: string
}
export const COMMANDS: Readonly<Record<string, Command>> // { typeset: runTypeset, ... }
export function usage(commands?): string
export function runCli(
  args: readonly string[],
  io: Omit<CliIo, 'argv'>,
  commands?,
): Promise<number>
export function nodeIo(): Omit<CliIo, 'argv'>
```

`runCli` takes `args[0]` as the command and passes the rest as `io.argv`. `--help`/`-h` prints `usage()` to stdout and returns 0 (Req 11.3); a missing or unknown command prints usage to stderr and returns 2 (Req 11.2); a command that throws has the error printed to stderr and returns 4 (Req 11.9). `nodeIo()` is the real I/O surface; it uses synchronous `node:fs` calls because `CliIo` is synchronous. Tests drive `runCli` with a fake `CliIo` and their own `commands`.

`main.ts` is the thin process entry: `process.exitCode = await runCli(process.argv.slice(2), nodeIo())`. It is never imported, so it needs no entry guard (on Node 24.2.0 `import.meta.main` is `false` for a type-stripped `.ts` entry, so it could not guard it anyway). It sets `process.exitCode` rather than calling `process.exit`, so Node flushes piped stdout/stderr before exiting (pipe writes are asynchronous on macOS). The root `revenant` script runs `main.ts` under type stripping.

### Boot smoke (apps/typesetter/test)

Uses `X64scSession` and `findX64sc` (re-exported from `@revenant/oracle`'s entry), builds the PRG with core's `crunch`/`assemblePrg`, installs it, types `RUN`, and checks the jiffy clock and the screen (Req 14).

## Data Models

- **ProgramLine**: `{ lineNo: number; text: string }` — one parsed program line (Req 4.1).
- **TypesetInputError**: `{ kind, sourceLine, lineNo?, column?, codePoint? }` — a rejected program (Req 4).
- **TypesetOptionsError**: `{ kind: 'title' | 'dialect-id' }` — a rejected title or oversized header (Req 6.7, 6.8).
- **Row**: `{ lineNo, text, code }` — one listing row (Req 6.1).
- **Page**: `{ rows, header, footer }`; **PageLayout**: `{ title, dialectId, codeLength, pages }` (Req 6).
- **TruthFile**: `schemaVersion`, `program`, `dialect`, `lines[{lineNo,text,code,page,row}]`, `provenance{source,sha256,generator,layout,codes}` (Req 10).
- **CliIo**: the injected I/O surface (Req 11), with a real implementation (`nodeIo()` in `apps/cli/src/dispatch.ts`) and a fake in tests.
- **DialectPlugin**, **ListingLine** (from `@revenant/core`): the checksum/parse contract the layout uses.
- **Page_Text**: `string[][]` — the plain-text form each round-trip property parses (Glossary).

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

The Typesetter_Engine is pure logic over a large input space (programs, titles), so property-based testing applies. The central property is the typeset round trip: typesetting a program then parsing the page text back returns the same lines and codes. The package-wiring, corpus-content, oracle, petcat and boot criteria are not input-varying (configuration, a single fixed program, or an external emulator), so they are covered by example, integration and smoke tests in the Testing Strategy, not by properties.

**Shared generators** (in `packages/typesetter/test/arbitraries.ts`).

- `progText` — a non-empty string that is Listing_Canonical, drawn only from MVP_Charset, with no leading space, no leading digit and no trailing space: built from BASIC keyword texts, quoted segments with interior spaces, and single non-`"` MVP characters, excluding `?` outside quotes. Reuses the `safeLine` style of `packages/core`'s arbitraries.
- `programLines` — a strictly increasing sequence of line numbers in 0–63999 paired with `progText`, each Typed_Line within 79 characters; length 1–120 (so multi-page layouts occur).
- `title` — 1–40 characters from `$20`–`$7E`, no leading digit or space and no trailing space.
- `defect` — a `(kind, mutate)` pair that turns a Valid_Program into one with exactly one line violating `kind`.
- `plugin` — the Dialect under test (`computeC64Proofreader2`).

Each property-based test uses `fast-check` with at least 100 runs, lives in its own `test/properties/pNN-*.test.ts` file, and is headed `// Feature: typesetter-corpus, Property N: <statement>` with a `**Validates: Requirements X.Y**` line.

### Property 1: Program parse/format identity

For all Valid_Programs, `parseProgram(formatProgram(lines))` deep-equals `lines`.
**Validates: Requirements 4.1, 5.2**

### Property 2: Line terminators do not change the parse

For all Valid_Programs, parsing the `formatProgram` output with every LF rewritten as CRLF returns the same Program_Lines as parsing the LF form.
**Validates: Requirements 4.2, 5.3**

### Property 3: Pagination invariant

For all Valid_Programs, `layout` produces `ceil(rows / 40)` pages; every page but the last holds exactly 40 Rows, the last holds the remainder (1–40), and concatenating the pages' Rows in order yields one Row per Program_Line in program order.
**Validates: Requirements 6.2**

### Property 4: Typeset round trip (layout Page_Text)

For all Valid_Programs and titles, parsing each Row line of the layout's Page_Text with the Dialect's `parseListingLine` yields, across pages in order, a `ListingLine` whose `lineNo` and `text` equal the program's and whose `code` equals `plugin.checksum(lineNo, text)`; and every header and footer line of the Page_Text parses to `null`.
**Validates: Requirements 6.1, 6.3, 6.4, 6.9, 15.1**

### Property 5: HTML round trip

For all Valid_Programs and titles, the Page_Text reconstructed from `renderHtml(layout)` with the `parse5` HTML parser (collecting each line's cells in document order and decoding entities) equals the layout's Page_Text exactly, spaces included.
**Validates: Requirements 7.2, 7.3, 7.5**

### Property 6: PDF round trip

For all Valid_Programs and titles, the per-page text runs reconstructed from `renderPdf(layout)` with `pdfjs-dist` (grouped by baseline from top to bottom, ordered by x) give, for each Row, a left run equal to the Row's Typed_Line (compared after trimming its right edge) and a right run equal to the Row's code, in program order.
**Validates: Requirements 8.3, 8.4**

### Property 7: Deterministic rendering

For all Valid_Programs and titles, rendering the HTML, the PDF and the truth JSON twice — with the system clock advanced between the two renders — produces identical strings and identical bytes.
**Validates: Requirements 9.1**

### Property 8: Truth JSON round trip

For all Valid_Programs and titles, `JSON.parse(renderTruth(buildTruth(layout, …)))` has a `lines` array whose entries' `lineNo`, `text` and `code`, in order, equal the Rows of the layout.
**Validates: Requirements 10.4**

### Property 9: Validation rejects a defect and writes nothing

For all Valid_Programs and every `defect` kind of Requirement 4, injecting one defect of that kind makes `parseProgram` throw a `TypesetInputError` of that kind at the defective source line, and running the Typeset_Command on the defective input through a recording fake `CliIo` exits with code 1 while making no `mkdirp` or `writeFile` call.
**Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 11.7, 11.10, 15.2**

## Error Handling

- **TypesetInputError** (`parseProgram`): one of the kinds of Requirement 4, with the 1-based `sourceLine` and, where relevant, `lineNo`, `column` and `codePoint`. Checks run in the fixed order of Req 4.11 and throw at the first offender, so the reported error is deterministic. `parseProgram` performs no I/O.
- **TypesetOptionsError** (`layout`): `kind: 'title'` for a title that breaks Req 6.7; `kind: 'dialect-id'` when the header label plus the title does not fit 87 columns (Req 6.8).
- **Layout self-check** (`layout`): if any Row line fails to parse back to its own `lineNo`, `text` and `code` (for example a `text` that `parseListingLine` would mis-split), `layout` throws and returns no Page_Layout (Req 6.9). The generators avoid such text, so this guards against a layout bug rather than ordinary input.
- **Typeset_Command exit codes** (Req 11): 0 success; 1 invalid program (a `TypesetInputError`, printed as `<path>:<sourceLine>: <kind>: <message>`); 2 usage (bad arguments, unknown dialect, unknown option, bad `--name` or title); 3 I/O failure (read or write); 4 any other uncaught error, mapped by the dispatcher. The command computes every output in memory before the first write, so an exit of 1 or 2 leaves the filesystem untouched (Req 11.10).
- **CLI_Dispatcher** (Req 11.2, 11.9): no or unknown command prints usage to stderr and exits 2; an uncaught throw from a command prints to stderr and exits 4.
- **Oracle, petcat, x64sc**: the corpus and boot tests gate on `oracleAvailable()`, `findPetcat()` and `findX64sc()` and report a titled skip when the tool or `local/proofreader.bas` is absent; the oracle and the emulator always terminate (their harnesses enforce a hard timeout). No failure of an absent tool fails the suite (Req 13.5, 13.7, 14.5).

All engine errors are plain data carriers with no I/O, so the engine stays pure and safe to call from property tests.

## Testing Strategy

Tooling: Vitest (non-watch) and `fast-check` in every new package; `pdfjs-dist` and `parse5` as dev dependencies of `@revenant/typesetter` for the PDF and HTML round trips; `@revenant/oracle` as a dev dependency of the app's test tree for the oracle and boot tests.

**Why PBT applies to the engine.** `parseProgram`, `formatProgram`, `layout`, `renderHtml`, `renderPdf`, `buildTruth` and `renderTruth` are pure functions over a large input space with universal properties (round trips, a pagination invariant, determinism, and validation rejection). These are the cases property-based testing covers best. The corpus, oracle, petcat and boot checks are not input-varying — they test one fixed program or an external emulator — so they are example and integration tests.

**Property tests** — one `fast-check` file each, Properties 1–9 above, in the package that owns the code:

- `packages/typesetter/test/properties/p01-program-roundtrip.test.ts` … `p08-truth-roundtrip.test.ts` for Properties 1–8.
- `apps/typesetter/test/properties/p09-validation-rejection.test.ts` for Property 9 (it drives the Typeset_Command through a fake `CliIo`, so it lives with the command).

**Example and edge tests** (Req 15.4):

- Dialect registry: `findDialect` hit, miss, no duplicate ids (Req 3).
- Parser: one example per TypesetInputError kind asserting `kind`, `sourceLine` and, for `charset`, `column` and `codePoint`; a two-defect line showing the fixed check order (Req 4.11); CRLF and final-terminator inputs (Req 4.2); Latin-1 decoding of a byte above `$7E` (Req 11.12).
- Layout/options: title-error cases and an over-wide dialect id (Req 6.7, 6.8); a Row whose gap is exactly six spaces (Req 6.6).
- HTML: a complete document with one section per page (Req 7.1); escaping of `&`, `<`, `>`, `"` (Req 7.3); no external resource, script or font (Req 7.4).
- PDF: `BaseFont /Courier`, `WinAnsiEncoding`, no `FontFile` in the bytes (Req 8.2); no `CreationDate`, `Producer` or `/ID` (Req 9.2); one A4 page per layout page (Req 8.1).
- Truth: the JSON shape, provenance fields, fixed key order, two-space indent and final LF (Req 10.1, 10.2, 10.3); the HTML and truth hold no absolute path, user or host name (Req 9.3).
- CLI: dispatch of a known command and its exit code (Req 11.1); no/unknown command → usage on stderr, exit 2 (Req 11.2); `--help` → usage on stdout, exit 0 (Req 11.3); a success run through a fake `CliIo` that records writes (Req 11.5); bad arguments → exit 2 (Req 11.6); a throwing `CliIo` → exit 3 (Req 11.8); an internal error → exit 4 (Req 11.9); the fake `CliIo` shows no stdin read and only the named input is read (Req 11.11).

**Corpus tests** (`packages/typesetter/test` for the content and freshness checks; `packages/core/test` for petcat parity, assumption T9):

- Content (Req 12): read `corpus/game.bas`; assert `parseProgram` succeeds, every line `lintOk`, every Typed_Line ≤ 79, every line Listing_Canonical, the required constructs present (title `PRINT`, `FOR`/`NEXT`, `IF`/`THEN`, `GOSUB`/`RETURN`, a quoted string with interior spaces, ≥ 3 `DATA` lines of 8–10 numbers), the digit-frequency rule for `0`/`1`/`5`/`8`, and none of `\ ^ _ [ ]`.
- Checksum and freshness (Req 13.2, 13.3): assert every `corpus/truth.json` code equals `computeC64Proofreader2.checksum`, the truth lines equal the parsed program, and regenerating HTML/PDF/truth in memory is byte-identical to the committed files.
- petcat parity (Req 13.7, T9): `describe.skipIf(findPetcat() === null)`; assert `assemblePrg` of the crunched corpus lines equals petcat's PRG for the corpus in petcat case, reusing `packages/core/test/helpers/petcat.ts`.

**Integration tests** (skip-aware):

- Oracle corpus (Req 13.4–13.6): `describe.skipIf(!oracleAvailable())`; run every truth line through `runOracle` and assert each code matches; the result is recorded in `docs/decisions.md` when run on a machine with the oracle.
- Boot smoke (Req 14): `describe.skipIf(findX64sc() === null)` in `apps/typesetter/test`; install the corpus PRG, type `RUN`, assert the title appears within 600 jiffies and no `ERROR` row, type three inputs and assert no `ERROR`.

**Smoke/wiring**: `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root cover the wiring (Req 1.5, 1.7), the type-stripping load (Req 2.4, via a test that imports the CLI entry and runs one typeset through a fake `CliIo`), and the legal hygiene (Req 16.4). Each test file keeps fewer than ten listing-shaped lines and builds larger programs with the generators or reads `corpus/game.bas`, so the listing guard stays clean (Req 15.5).

**Determinism of the property tests.** The generators use fast-check's seeded randomness; the determinism property (Property 7) advances a stubbed clock between renders to prove the output does not depend on it. No property test reads the network or the real clock.

### VERIFY items (confirmed during implementation, recorded in `docs/decisions.md`)

1. **pdf-lib determinism** — re-confirm, inside the package test, that `updateMetadata: false` plus cleared info fields plus `useObjectStreams: false` gives byte-identical renders across a clock change (scratch probe already showed byte-identity and no `CreationDate`/`Producer`/`/ID`).
2. **pdf-lib licence chain** — re-run `node tools/license-report/report.mjs` (extended to read `dependencies`) and confirm pdf-lib MIT and its deps `@pdf-lib/standard-fonts` MIT, `@pdf-lib/upng` MIT, `pako` MIT/Zlib, `tslib` 0BSD into `docs/licenses.md`.
3. **pdfjs-dist text extraction** — confirm the import path that works under Node 24 (`pdfjs-dist/legacy/build/pdf.mjs` in the probe) and that the two runs per Row reconstruct as designed; silence the `standardFontDataUrl` warning in test setup.
4. **Type-stripping import change** — confirm that adding `.ts` extensions across `@revenant/core` and `@revenant/dialects` leaves their tests, type checks and lint green and lets `apps/cli/src/main.ts` load under `node --disable-warning=ExperimentalWarning`.
5. **Boot jiffy read** — confirm the jiffy clock at `$A0`–`$A2` (high byte first) advances during `RUN` and that 600 jiffies is a comfortable bound for the corpus title to appear.
6. **petcat case for the corpus** — confirm the corpus tokenizes identically to petcat in petcat case, as `packages/core`'s Property 22 does for generated lines.

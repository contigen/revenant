# Requirements Document

## Introduction

The `typesetter-corpus` feature builds the core of App B, the Typesetter, and the project's own demo listing (handoff Phase 0.4 and 0.5, Appendix B "Typeset round trip", Appendix H).

The Typesetter takes a BASIC program file and a dialect id and produces a printable type-in listing page, as HTML and as PDF. Each row shows `<line number> <program text>`, with the dialect's checksum code in a separate column to the right that is not part of the typed text. Every page has a header with the program name and a footer with the page number. The layout is Revenant's own and is designed so that OCR can read it back: monospace type, black on white, generous line spacing and a plain blank gap before the code column.

The pure layout and rendering logic lives in a new engine package, `@revenant/typesetter` (`packages/typesetter`), because `.kiro/steering/structure.md` says engine logic lives in `packages/*` and apps only import it. The command-line entry for the `typeset` command lives in `apps/typesetter`; the React user interface of App B comes later in the `apps` spec. A small dispatcher in `apps/cli` routes `pnpm revenant <command>` to the app that owns each command. The handoff later adds `pnpm revenant repair <image>`, owned by App A. Everything runs with Node's built-in type stripping and needs no build step, like the listing guard.

The feature also authors `corpus/game.bas`, a short program the project writes itself, and uses the CLI to generate `corpus/page.html`, `corpus/page.pdf` and `corpus/truth.json` from it. Tests check that the truth codes equal the dialect's checksum, that they equal the genuine Proofreader's codes when the private oracle is available, that the program lints clean and tokenizes like `petcat`, and that it boots in headless `x64sc`. Tests that need `x64sc`, `petcat` or the private `local/proofreader.bas` skip cleanly when it is absent, so CI keeps passing without VICE.

The feature ends at human stop H2: after `corpus/page.pdf` is committed, the run stops once and asks the human to print the page and photograph it three times. A `docs/HUMAN_TODO.md` file lists that stop together with the other human-only items.

Out of scope: the React UI of App B, OCR, the repair loop, the emulator bridge as a product API (the `emulator-bridge` spec owns it), PETSCII glyph mapping for `\`, `^` and `_`, and paper sizes other than A4.

### Assumptions

- **T1 (page geometry):** A4 portrait only; Courier 10 pt (6 pt advance); 16 pt line pitch; a 79-column program column, a 6-column blank gap and the code column; at most 40 rows per page. 79 is the longest line the C64 screen editor accepts, as measured by the oracle (`MAX_TYPED_LENGTH` in `tools/oracle/src/oracle.ts`), so every line a reader can type fits, and every line that fits can be typed and checked by the oracle.
- **T2 (errors):** validation reports the first error in source order and stops. Lines are never wrapped, truncated or repaired.
- **T3 (title):** the program name printed in the page header comes from `--title`. Without `--title` it is the input file's base name without `.bas`, in uppercase. A title has 1 to 40 printable ASCII characters and does not start with a digit or a space.
- **T4 (dispatcher location):** the `pnpm revenant` dispatcher is its own private workspace package at `apps/cli`, because its commands belong to different apps.
- **T5 (no build step):** Node's type stripping cannot load `@revenant/core` today, because its relative imports have no file extension (checked on Node 24.2.0: `ERR_MODULE_NOT_FOUND` for `packages/core/src/tokens`). This feature changes the relative imports in the `src/` trees of `@revenant/core` and `@revenant/dialects` to explicit `.ts` paths, as `tools/listing-guard` already does.
- **T6 (truth file):** `typeset` writes the truth file only when `--truth <file>` is given. The corpus artifacts are named `page.html` and `page.pdf` through `--name page`.
- **T7 (abbreviations):** a line counts as typed without abbreviations when it is Listing_Canonical: `detokenize(crunch(text))` equals `text`. This rejects `?` for `PRINT` outside quotes, DATA and REM. Shifted-letter abbreviations are already outside MVP_Charset.
- **T8 (glyphs):** the page prints the ASCII glyph of each MVP_Charset code point. The corpus program avoids `\`, `^`, `_`, `[` and `]`, whose C64 glyphs differ.
- **T9 (petcat check location):** the corpus petcat check lives in `packages/core/test`, next to the existing petcat helper, so the helper is reused rather than copied. It reads `corpus/game.bas` as a data file.
- **T10 (H8 wording):** the handoff names H8 only as "Kiro credits". `docs/HUMAN_TODO.md` records it under that name for the human to complete from the hackathon rules.

## Glossary

- **Typesetter_Engine**: The new `@revenant/typesetter` workspace package at `packages/typesetter`. It holds the pure program-file parser and printer, the validator, the layout and the HTML, PDF and truth renderers. It performs no file or network I/O.
- **Typesetter_App**: The `apps/typesetter` workspace package (`@revenant/typesetter-app`). In this feature it holds only the Typeset_Command module; the React UI comes in a later spec.
- **CLI_Dispatcher**: The `apps/cli` workspace package (`@revenant/cli`) whose entry `apps/cli/src/main.ts` reads the command name and runs the matching command. The root script `revenant` runs it.
- **Typeset_Command**: The `typeset` command, run as `pnpm revenant typeset <file.bas> --dialect <id> --out <dir>` with the options of Requirement 11.
- **CLI_IO**: The injected input/output interface the CLI_Dispatcher and the Typeset_Command use for arguments, file reads, directory creation, file writes and the two output streams, so tests can replace real I/O.
- **Program_File**: A text file holding one BASIC line per text line in the form `<lineNo> <text>`, separated by LF or CRLF, with an optional final line terminator.
- **Program_Line**: One parsed line of a Program_File: `{ lineNo, text }`.
- **MVP_Charset**: ASCII code points `$20`–`$5F` inclusive, as defined by `@revenant/core` (`MVP_CHARSET_MIN`, `MVP_CHARSET_MAX`).
- **Typed_Line**: The characters a reader types for a Program_Line: the line number in decimal without leading zeros, one space, and the text.
- **Typed_Limit**: 79 characters, the longest Typed_Line the C64 screen editor accepts (`MAX_TYPED_LENGTH` in `tools/oracle/src/oracle.ts`).
- **Listing_Canonical**: A text for which `detokenize(crunch(text))` from `@revenant/core` equals the text, meaning the C64 `LIST` command would show it exactly as typed.
- **Valid_Program**: A non-empty sequence of Program_Lines that passes every check of Requirement 4.
- **TypesetInputError**: The error the Typesetter_Engine throws for a Program_File that is not a Valid_Program. It carries a `kind`, the 1-based `sourceLine`, and where relevant the BASIC `lineNo`, the 1-based `column` and the `codePoint`.
- **TypesetOptionsError**: The error the Typesetter_Engine throws for an invalid title or a dialect id that does not fit the page header.
- **Dialect**: A `DialectPlugin` from `@revenant/core`, such as `computeC64Proofreader2` from `@revenant/dialects`.
- **Dialect_Registry**: The list of Dialects exported by `@revenant/dialects` and its lookup function by `id`.
- **Page_Layout**: The Typesetter_Engine's in-memory model of a typeset listing: the title, the Dialect id, and the pages, each holding its rows, header and footer.
- **Row**: One listing row of a page: `lineNo`, `text`, and `code`, where `code` is the Dialect's `checksum(lineNo, text)`.
- **Program_Column**: The left column of a Row, 79 character cells wide, holding the Typed_Line.
- **Code_Gap**: The 6 blank character cells between the Program_Column and the Code_Column. It holds no leader dots, rules or other marks.
- **Code_Column**: The right column of a Row, holding the code.
- **Page_Furniture**: The header line (the title on the left and `CODES: <dialect id>` on the right) and the footer line (`PAGE <i> OF <n>`) of each page.
- **Page_Text**: The plain-text form of a Page_Layout, one list of lines per page: the header line, then one line per Row, then the footer line. A Row line is the Typed_Line padded with spaces to 79 characters, then 6 spaces, then the code. The header line is the title padded with spaces to `87 − label length` characters, followed by the label `CODES: <dialect id>`. The footer line is `PAGE <i> OF <n>`.
- **HTML_Page**: The HTML document the Typesetter_Engine renders from a Page_Layout.
- **PDF_Page**: The PDF document the Typesetter_Engine renders from a Page_Layout with `pdf-lib`.
- **Truth_File**: The JSON document that records the program name, the Dialect id, every Row with its page and row position, and the provenance.
- **Corpus_Program**: `corpus/game.bas`, a BASIC program the project authors itself.
- **Corpus_Artifacts**: `corpus/page.html`, `corpus/page.pdf` and `corpus/truth.json`, generated from the Corpus_Program by the Typeset_Command.
- **Oracle_Harness**: The existing `@revenant/oracle` package at `tools/oracle` (`oracleAvailable`, `runOracle`, `X64scSession`).
- **x64sc**: VICE's C64 emulator, run headless through `X64scSession` in `tools/oracle/src/x64sc.ts`.
- **petcat**: VICE's BASIC tokenizer, driven by `packages/core/test/helpers/petcat.ts`.
- **Boot_Smoke_Test**: The test that installs the Corpus_Program in headless x64sc, runs it and reads the screen.
- **Human_Todo**: The file `docs/HUMAN_TODO.md`, the list of tasks only the human can do.
- **H2_Gate**: The explicit task at which the run stops and asks the human for the three photos of the printed Corpus page.
- **Decisions_Log**: `docs/decisions.md`, the dated decision record (date, decision, reason, evidence).
- **Evidence_Log**: `docs/kiro-log.md`, the append-only record of Kiro-assisted work.

## Requirements

### Requirement 1: Workspace packages and wiring

**User Story:** As a developer, I want the new engine, app and CLI packages wired into the workspace, so that they are linted, type-checked and tested with the rest of the project.

#### Acceptance Criteria

1. THE Typesetter_Engine SHALL exist at `packages/typesetter` with a `package.json` named `@revenant/typesetter`, private, `"type": "module"`, a root `exports` entry pointing at `./src/index.ts`, `test` and `typecheck` scripts, `@revenant/core`, `@revenant/dialects` and `pdf-lib` as dependencies, and `vitest`, `fast-check`, `pdfjs-dist` and `parse5` as dev dependencies.
2. THE Typesetter_App SHALL exist at `apps/typesetter` with a `package.json` named `@revenant/typesetter-app`, private, `"type": "module"`, an `exports` entry `./cli` pointing at the Typeset_Command module, `test` and `typecheck` scripts, and `@revenant/typesetter` and `@revenant/dialects` as dependencies.
3. THE CLI_Dispatcher SHALL exist at `apps/cli` with a `package.json` named `@revenant/cli`, private, `"type": "module"`, `test` and `typecheck` scripts, and `@revenant/typesetter-app` as a dependency.
4. Each new package SHALL provide a `tsconfig.json` that extends `../../tsconfig.base.json` with `strict`, `allowImportingTsExtensions` and `erasableSyntaxOnly` enabled, and a Vitest configuration that runs once in non-watch mode.
5. WHEN a developer runs `pnpm test`, `pnpm typecheck` or `pnpm lint` from the repository root, THE workspace SHALL include the three new packages and exit 0 when every check passes.
6. THE new packages SHALL be discovered by the existing `packages/*` and `apps/*` workspace globs, leaving `pnpm-workspace.yaml` unchanged.
7. WHEN the CI workflow runs on a runner without VICE, THE CI workflow SHALL pass with every test that needs x64sc, petcat or `local/proofreader.bas` reported as skipped.
8. WHEN this feature's tasks complete, THE `.kiro/steering/structure.md` file SHALL tag `packages/typesetter`, `apps/typesetter`, `apps/cli` and `corpus/` as `(exists)`, note that `apps/typesetter` holds only the CLI command until the `apps` spec adds the UI, and list `corpus/photos/` as `(planned)`.
9. WHEN this feature adds a runtime dependency, THE `docs/licenses.md` file SHALL list every direct runtime and dev dependency with its installed version and licence, generated by `tools/license-report/report.mjs` extended to read `dependencies` as well as `devDependencies`.

### Requirement 2: Running without a build step

**User Story:** As a developer, I want the CLI to run directly with Node's type stripping, so that no build step is needed, as with the listing guard.

#### Acceptance Criteria

1. THE root `package.json` SHALL define a `revenant` script that runs `node --disable-warning=ExperimentalWarning apps/cli/src/main.ts`, passing every further argument to the CLI_Dispatcher.
2. THE `src/` files of `@revenant/core`, `@revenant/dialects`, the Typesetter_Engine, the Typesetter_App and the CLI_Dispatcher SHALL write every relative import and re-export specifier with an explicit `.ts` file extension.
3. THE `src/` files loaded by the CLI SHALL use only TypeScript syntax that type stripping can erase, enforced by `erasableSyntaxOnly` in each package's `tsconfig.json`.
4. WHEN `node --disable-warning=ExperimentalWarning apps/cli/src/main.ts typeset` runs on Node 24 with a Valid_Program, THE CLI_Dispatcher SHALL load every imported workspace module without a compile step and write the outputs.
5. WHEN the import specifiers of `@revenant/core` and `@revenant/dialects` change to `.ts` paths, THE existing tests, type checks and lint of those packages SHALL continue to pass unchanged.

### Requirement 3: Dialect lookup

**User Story:** As a CLI user, I want to pick the checksum dialect by its id, so that the same command works for every dialect that has a plugin.

#### Acceptance Criteria

1. THE `@revenant/dialects` package SHALL export a read-only Dialect_Registry list containing `computeC64Proofreader2`, and a function `findDialect(id)` that returns the Dialect whose `id` equals the argument.
2. IF `findDialect(id)` is called with an id that no Dialect in the Dialect_Registry has, THEN THE Dialect_Registry SHALL return `undefined`.
3. THE Dialect_Registry SHALL contain no two Dialects with the same `id`.

### Requirement 4: Program file parsing and validation

**User Story:** As a listing author, I want a bad program file rejected with a precise error, so that I never print a page that cannot be typed in or checked.

#### Acceptance Criteria

1. WHEN the Typesetter_Engine parses a Program_File whose every line passes the checks of this requirement, THE Typesetter_Engine SHALL return one Program_Line per text line, in file order, with `lineNo` set to the decimal value of the line number and `text` set to every character after the single separating space.
2. THE Typesetter_Engine SHALL accept LF and CRLF line terminators and an optional terminator after the last line, and SHALL treat any other empty line as a `syntax` error.
3. IF a line contains a character outside MVP_Charset, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `charset` that carries the 1-based column and the code point of the first such character.
4. IF a line does not consist of a line number of 1 to 5 ASCII digits without leading zeros (except `0` itself), followed by exactly one space and the text, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `syntax`; a line consisting of a line number alone, or a line number followed by one space and nothing else, SHALL instead throw a TypesetInputError of kind `empty-text`.
5. IF a line number is greater than 63999, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `line-number-range`.
6. IF a line number is not strictly greater than the line number of the previous line, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `line-order`.
7. IF the text of a line starts with a space, starts with a digit, or ends with a space, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `leading-space`, `leading-digit` or `trailing-space` respectively.
8. IF the Typed_Line of a line is longer than the Typed_Limit, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `too-long` that states the length and the limit, and SHALL NOT wrap or truncate the line.
9. IF the text of a line is not Listing_Canonical, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `not-canonical` that names keyword abbreviations such as `?` as the likely cause.
10. IF a Program_File contains no lines, THEN THE Typesetter_Engine SHALL throw a TypesetInputError of kind `empty-program`.
11. WHEN a Program_File has more than one invalid line, THE Typesetter_Engine SHALL report the first invalid line in file order, applying the checks to each line in this order: `charset`, `syntax`, `empty-text`, `line-number-range`, `line-order`, `leading-space`, `leading-digit`, `trailing-space`, `too-long`, `not-canonical`.
12. THE TypesetInputError message SHALL contain the 1-based source line number, the error kind and a description of the problem.

### Requirement 5: Program file printing and round trip

**User Story:** As a developer, I want a printer for program files, so that a parsed program can be written back and parsing it again gives the same program.

#### Acceptance Criteria

1. THE Typesetter_Engine SHALL provide `formatProgram(lines)` that writes each Program_Line as its Typed_Line followed by one LF.
2. FOR ALL Valid_Programs, parsing the output of `formatProgram` SHALL return Program_Lines equal to the input (round trip).
3. FOR ALL Valid_Programs, parsing the `formatProgram` output with every LF replaced by CRLF SHALL return the same Program_Lines as parsing the LF form.

### Requirement 6: Page layout

**User Story:** As a reader with a printer, I want a documented page layout with a separate code column, header and page numbers, so that I can type the program in and check each line.

#### Acceptance Criteria

1. WHEN the Typesetter_Engine lays out a Valid_Program with a Dialect and a title, THE Typesetter_Engine SHALL produce one Row per Program_Line, in program order, with `code` equal to the Dialect's `checksum(lineNo, text)`.
2. THE Typesetter_Engine SHALL place at most 40 Rows on a page, fill every page except the last with 40 Rows, and produce `ceil(rows / 40)` pages.
3. THE Typesetter_Engine SHALL give every page a header line with the title on the left and the label `CODES: <dialect id>` ending at the right edge of the Code_Column, and a footer line `PAGE <i> OF <n>`, where `i` is the 1-based page number and `n` the page count.
4. THE Typesetter_Engine SHALL print each Row as the Typed_Line in the Program_Column, starting at the left edge, followed by the Code_Gap of 6 blank character cells and the code in the Code_Column, so that the code is not part of the typed text.
5. THE Typesetter_Engine SHALL draw all page text in a monospace font (Courier in the PDF_Page) at 10 pt with a 16 pt line pitch, in black on a white background, on A4 portrait pages.
6. THE Typesetter_Engine SHALL draw no leader dots, rules, boxes or other marks in the Code_Gap or between Rows.
7. IF the title is empty, longer than 40 characters, contains a character outside `$20`–`$7E`, starts with a digit or a space, or ends with a space, THEN THE Typesetter_Engine SHALL throw a TypesetOptionsError of kind `title`.
8. IF the header label `CODES: <dialect id>` plus two spaces and the title does not fit in 87 columns, THEN THE Typesetter_Engine SHALL throw a TypesetOptionsError of kind `dialect-id`.
9. IF a Row line of the Page_Text does not parse with the Dialect's `parseListingLine` to the Row's own `lineNo`, `text` and `code`, THEN THE Typesetter_Engine SHALL throw a layout self-check error and return no Page_Layout.
10. THE design SHALL document the layout geometry (page size, margins, font, size, line pitch, column widths, rows per page and the furniture positions) and explain how each choice helps OCR.

### Requirement 7: HTML rendering

**User Story:** As a reader, I want a printable HTML page, so that I can preview and print the listing from a browser.

#### Acceptance Criteria

1. WHEN the Typesetter_Engine renders a Page_Layout to HTML, THE Typesetter_Engine SHALL return a complete UTF-8 HTML document with one page section per page, each holding the header, the Rows and the footer of that page.
2. THE HTML_Page SHALL mark up each Row with separate elements for the Program_Column text and the code, and SHALL preserve every space of the Typed_Line exactly (`white-space: pre`).
3. THE HTML_Page SHALL escape `&`, `<`, `>` and `"` in every text it emits.
4. THE HTML_Page SHALL use print CSS for A4 pages with a page break after every page section except the last, a monospace system font stack, and no web font, script, image or external resource.
5. FOR ALL Valid_Programs, the Page_Text extracted from the HTML_Page with an HTML parser SHALL equal the Page_Text of the Page_Layout.

### Requirement 8: PDF rendering

**User Story:** As a reader, I want a PDF page that prints the same everywhere, so that the printed page matches what the OCR expects.

#### Acceptance Criteria

1. WHEN the Typesetter_Engine renders a Page_Layout to PDF, THE Typesetter_Engine SHALL return the bytes of a PDF document built with `pdf-lib`, with one A4 page per Page_Layout page.
2. THE PDF_Page SHALL use the PDF standard font Courier with WinAnsi encoding and SHALL embed no font program.
3. THE PDF_Page SHALL draw the Program_Column text of each Row as one text run starting at the Program_Column's left edge and the code as a separate text run starting at the Code_Column's left edge.
4. FOR ALL Valid_Programs, the Page_Text reconstructed from the PDF_Page's text content with `pdfjs-dist` SHALL equal the Page_Text of the Page_Layout.
5. THE design SHALL record the verified licence of `pdf-lib` and of each of its runtime dependencies, and the verified standard-font behaviour.

### Requirement 9: Deterministic output

**User Story:** As a maintainer, I want identical input to give identical files, so that committed artifacts can be checked for freshness and diffs mean real changes.

#### Acceptance Criteria

1. FOR ALL Valid_Programs, titles and Dialects, rendering the HTML_Page, the PDF_Page or the Truth_File twice SHALL produce identical strings or identical bytes, regardless of the system clock between the two renders.
2. THE PDF_Page SHALL contain no creation date, modification date, producer, creator or document ID that depends on the clock, the machine or a random source.
3. THE HTML_Page and the Truth_File SHALL contain no timestamp, absolute path, user name or host name.

### Requirement 10: Truth file

**User Story:** As the developer of the OCR evaluation, I want a machine-readable record of what was printed, so that recovered lines can be scored against ground truth.

#### Acceptance Criteria

1. WHEN the Typesetter_Engine renders a Truth_File, THE Typesetter_Engine SHALL return JSON with `schemaVersion` 1, `program` (the title), `dialect` (the Dialect id), `lines` (one entry per Row with `lineNo`, `text`, `code`, 1-based `page` and 1-based `row`), and `provenance`.
2. THE Truth_File `provenance` SHALL record the source file's base name, the SHA-256 of the source bytes, the generator `@revenant/typesetter`, the layout name `revenant-typeset-v1`, and a statement that the codes were computed by the Dialect's checksum function.
3. THE Typesetter_Engine SHALL serialise the Truth_File with keys in a fixed order, two-space indentation and one final LF.
4. FOR ALL Valid_Programs, parsing the Truth_File JSON SHALL yield `lines` whose `lineNo`, `text` and `code` equal the Rows of the Page_Layout in order.

### Requirement 11: CLI dispatcher and typeset command

**User Story:** As a CLI user, I want `pnpm revenant typeset <file.bas> --dialect <id> --out <dir>`, so that I can produce a printable listing in one non-interactive command.

#### Acceptance Criteria

1. WHEN the CLI_Dispatcher is run with a known command name, THE CLI_Dispatcher SHALL run that command with the remaining arguments and exit with the command's exit code.
2. IF the CLI_Dispatcher is run with no command or an unknown command, THEN THE CLI_Dispatcher SHALL print the usage, listing every command, to standard error and exit with code 2.
3. WHEN the CLI_Dispatcher or the Typeset_Command is run with `--help`, THE CLI_Dispatcher SHALL print the usage, including the exit codes, to standard output and exit with code 0.
4. THE Typeset_Command SHALL accept one input path and the options `--dialect <id>` (required), `--out <dir>` (required), `--name <base>` (default: the input base name without `.bas`), `--title <text>` (default per assumption T3) and `--truth <file>` (optional).
5. WHEN the Typeset_Command succeeds, THE Typeset_Command SHALL create the output directory if it is missing, write `<out>/<name>.html` and `<out>/<name>.pdf`, write the Truth_File to the `--truth` path when that option is given, print one line per written file to standard output, and exit with code 0.
6. IF the arguments are invalid (a missing input path, a missing or unknown option, a `--dialect` id not in the Dialect_Registry, a `--name` containing a path separator, or an invalid title), THEN THE Typeset_Command SHALL print the problem to standard error and exit with code 2.
7. IF the input is not a Valid_Program, THEN THE Typeset_Command SHALL print `<input path>:<source line>: <kind>: <message>` to standard error and exit with code 1.
8. IF the input file cannot be read or an output file cannot be written, THEN THE Typeset_Command SHALL print the path and the system error to standard error and exit with code 3.
9. IF an unexpected internal error occurs, THEN THE CLI_Dispatcher SHALL print the error to standard error and exit with code 4.
10. IF the Typeset_Command exits with code 1 or 2, THEN THE Typeset_Command SHALL have created no directory and written no file.
11. THE CLI_Dispatcher and the Typeset_Command SHALL read no standard input, ask no questions, and make no network calls.
12. THE Typeset_Command SHALL read the input file as bytes and decode each byte as one character (Latin-1), so that a byte outside MVP_Charset is reported at its own column.

### Requirement 12: Corpus program

**User Story:** As the project owner, I want a short program of our own that is fun to run and stresses the OCR, so that the demo and the tests use only material we own.

#### Acceptance Criteria

1. THE Corpus_Program SHALL be a BASIC V2 program written by the project, stored at `corpus/game.bas` as a Program_File, with between 26 and 34 lines.
2. THE Corpus_Program SHALL be a Valid_Program: uppercase MVP_Charset text only, no PETSCII control or graphics characters, every line Listing_Canonical (no keyword abbreviations), every Typed_Line within the Typed_Limit, no text starting with a digit and no text ending with a space.
3. THE Corpus_Program SHALL contain a title printed with `PRINT`, a `FOR`/`NEXT` loop, an `IF`/`THEN`, a `GOSUB` with its `RETURN`, a string literal with spaces inside the quotes, and at least 3 `DATA` lines of 8 to 10 numbers each that together contain each of the digits `0`, `1`, `5` and `8` at least 5 times.
4. THE Corpus_Program SHALL avoid the characters `\`, `^`, `_`, `[` and `]`.
5. WHEN the Corpus_Program is run, THE Corpus_Program SHALL show its title screen and then offer about 10 seconds of play, either as a number-guessing game or as a short animation; a ghost or Kiroween theme is welcome.
6. FOR every line of the Corpus_Program, `lint(text)` from `@revenant/core` SHALL return no issue.

### Requirement 13: Corpus artifacts and checks

**User Story:** As the developer of the OCR and repair specs, I want a printed page and its ground truth generated from the corpus by our own tool, so that later tests photograph and score a page whose content we know.

#### Acceptance Criteria

1. THE Corpus_Artifacts SHALL be generated by running the Typeset_Command on `corpus/game.bas` with `--dialect compute-c64-proofreader-2 --out corpus --name page --truth corpus/truth.json` and the Corpus_Program's title, through a root script `corpus:typeset`, and SHALL be committed.
2. THE corpus check test SHALL assert that every `code` in `corpus/truth.json` equals `computeC64Proofreader2.checksum(lineNo, text)` and that the `lines` equal the Program_Lines of `corpus/game.bas`.
3. THE corpus check test SHALL regenerate the Corpus_Artifacts in memory with the same arguments and assert that they are byte-identical to the committed files.
4. WHILE the Oracle_Harness is available, THE oracle corpus test SHALL run every line of `corpus/truth.json` through `runOracle` and assert that each Oracle_Code equals the truth `code`.
5. IF the Oracle_Harness is unavailable, THEN THE oracle corpus test SHALL be reported as skipped with the reason in its title.
6. WHEN the oracle corpus test is run on a machine with the Oracle_Harness available, THE Decisions_Log SHALL record the date, the number of lines checked, the number that agreed, and the command used.
7. WHILE petcat is on `PATH`, THE petcat corpus test SHALL assert that `assemblePrg` of the `crunch`ed Corpus_Program lines is byte-identical to the PRG petcat produces from the same program in petcat case, and SHALL be reported as skipped with the reason otherwise.

### Requirement 14: Boot smoke test

**User Story:** As the project owner, I want the corpus program booted in a real emulator, so that the demo program is known to run before it is printed.

#### Acceptance Criteria

1. WHILE x64sc is on `PATH`, THE Boot_Smoke_Test SHALL install the PRG built from the Corpus_Program with `X64scSession.installBasicProgram`, type `RUN`, and read the screen.
2. WHEN the Corpus_Program has been run in the Boot_Smoke_Test, THE Boot_Smoke_Test SHALL assert that the title text appears on screen before the C64 jiffy clock (`TI`, memory `$A0`–`$A2`) has advanced by 600 jiffies (10 emulated seconds) since `RUN`, and that no screen row contains `ERROR`.
3. WHEN the title screen is shown, THE Boot_Smoke_Test SHALL type three inputs suited to the program and assert that no screen row contains `ERROR` afterwards.
4. THE Boot_Smoke_Test SHALL use a hard wall-clock session timeout only as a hang guard and SHALL always close the emulator.
5. IF x64sc is not on `PATH`, THEN THE Boot_Smoke_Test SHALL be reported as skipped with the reason in its title.
6. THE Boot_Smoke_Test SHALL be a test in the Typesetter_App test tree and SHALL add no emulator API to any package's public exports other than re-exporting `X64scSession` and `findX64sc` from the Oracle_Harness entry point.

### Requirement 15: Correctness properties as tests

**User Story:** As a developer, I want property-based tests for the typeset round trip, determinism and validation, so that the Typesetter is checked over many generated programs.

#### Acceptance Criteria

1. FOR ALL Valid_Programs and valid titles, parsing each Row line of the Page_Text with the Dialect's `parseListingLine` SHALL return, across pages in order, exactly the program's `lineNo` and `text` with `code` equal to `checksum(lineNo, text)`, and every Page_Furniture line SHALL parse to `null` (typeset round trip).
2. FOR ALL Valid_Programs with one injected defect of a kind from Requirement 4, the Typesetter_Engine SHALL throw a TypesetInputError of that kind at the defective source line, and the Typeset_Command SHALL exit with code 1 having written nothing.
3. Each property-based test SHALL use `fast-check` with at least 100 runs, SHALL start with a `// Feature: typesetter-corpus, Property N: <statement>` comment followed by a `**Validates: Requirements X.Y**` line, and SHALL live in its own `test/properties/pNN-*.test.ts` file in the package that owns the code under test.
4. THE example tests SHALL cover every TypesetInputError kind, every TypesetOptionsError kind, CRLF input, HTML escaping, the Truth_File shape, and every CLI exit code.
5. THE test files SHALL each contain fewer than 10 listing-shaped lines, so that `pnpm guard:listings` stays clean, and SHALL generate larger programs in memory or read `corpus/game.bas`.

### Requirement 16: Legal and provenance

**User Story:** As the project owner, I want the corpus and tests to hold only our own material, so that the repository stays free of magazine content.

#### Acceptance Criteria

1. THE `corpus/` directory SHALL contain only the Corpus_Program, the Corpus_Artifacts generated from it, and the human's photos of the printed Corpus page.
2. THE Corpus_Program, the tests and the docs SHALL contain no magazine listing text, scan, article text, Proofreader program text, Proofreader DATA values or disassembly.
3. THE tests SHALL read the Proofreader only through the Oracle_Harness from the git-ignored `local/proofreader.bas`.
4. WHEN this feature completes, `git status --porcelain` SHALL list nothing under `local/`, and `pnpm guard:listings` SHALL exit 0.

### Requirement 17: Human stop H2 and the human to-do list

**User Story:** As the human owner, I want one clear stop with exact photo instructions and a single list of my remaining tasks, so that nothing human-only is forgotten before the deadline.

#### Acceptance Criteria

1. THE Human_Todo SHALL list H2: print `corpus/page.pdf` on A4 at 100 % scale and take three photos into `corpus/photos/` named `straight.jpg` (page flat, camera square to it), `skewed.jpg` (page rotated about 10°) and `dim.jpg` (dim room light, no flash), each a JPEG of at most about 3 MB, then commit them.
2. THE Human_Todo SHALL list H3 (choose the hackathon category by 3 December 2026), H4 (a public YouTube demo video under 3 minutes with no third-party trademarks or copyrighted music), H5 (a blog post that mentions Kiroween 2026), H6 (a social post that starts with `#KiroweenHackathon26`), H7 (the Devpost submission by 3 December 2026) and H8 (Kiro credits).
3. THE Human_Todo SHALL list the pending items: push the local commits that are not on `origin` (naming each commit hash, including this feature's commits if the push in this feature fails), confirm that both hooks in `.kiro/hooks/` fire in a fresh Kiro session, and add a `KIRO_API_KEY` repository secret for the CI `kiro-review` job.
4. WHEN `corpus/page.pdf` has been generated and committed, THE task list SHALL reach the H2_Gate, at which the run stops once and asks the human for the three photos, and SHALL run no further task in this feature.

### Requirement 18: Evidence log and delivery

**User Story:** As the project owner, I want a truthful log entry and a clean push, so that the hackathon evidence is real and the work is delivered.

#### Acceptance Criteria

1. THE feature SHALL append at least one Evidence_Log entry using the template heading `## <date> — <phase/task>` with the bullets Kiro feature used, What I asked / configured, What Kiro produced, What went wrong or surprised me, and Evidence, written from real results only.
2. THE feature SHALL record its decisions (package split, dispatcher location, type-stripping import change, layout geometry, the `pdf-lib` and `pdfjs-dist` checks, and the oracle corpus result) in the Decisions_Log with date, decision, reason and evidence.
3. THE feature SHALL make checkpoint commits at documented points and SHALL finish with `git push origin HEAD`, never a force push.
4. IF `git push origin HEAD` is blocked or does not finish, THEN THE feature SHALL record the unpushed commit hashes in the Human_Todo and continue to the H2_Gate.

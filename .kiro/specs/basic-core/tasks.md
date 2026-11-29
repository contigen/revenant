# Implementation Plan: basic-core

## Overview

Build `@revenant/core` in TypeScript as a pnpm workspace package, following the module order in design.md: `types.ts` → `tokens.ts` → `tokenize.ts` → `detokenize.ts` → `prg.ts` → `listing.ts` → `lint.ts` → `index.ts`. Then add the petcat parity test and the lint performance test. Each module task is followed by its property-based tests (one sub-task per design property, in `packages/core/test/properties/pNN-*.test.ts`) and example unit tests for the concrete cases named in the requirements. Property tests use fast-check with at least 100 runs, except Properties 1–3 (at least 1000 runs, Req 10.5) and Property 22 (at most 25 runs, Req 12.1). Each property test file starts with the comment `// Feature: basic-core, Property N: <statement>` and names the requirement clauses it validates.

Environment: Node 24.2.0, pnpm 10.34.9, and `petcat` on PATH in `~/.local/bin`. The petcat case convention (lowercase every letter of the petcat input) is already recorded in `docs/decisions.md` and resolves Req 12.4.

## Tasks

- [x] 1. Scaffold the pnpm workspace and the `packages/core` package
  - [x] 1.1 Create the workspace root files
    - Create `pnpm-workspace.yaml` listing `packages/*`, `apps/*` and `tools/*`
    - Create a private root `package.json` with `"packageManager": "pnpm@10.34.9"`, `"engines": { "node": ">=24" }`, and scripts `test` (`pnpm -r --if-present test`) and `typecheck` (`pnpm -r --if-present typecheck`), both non-interactive
    - Create `tsconfig.base.json` with `strict: true`, `module: "ESNext"`, `moduleResolution: "Bundler"`, `target: "ES2023"`, `verbatimModuleSyntax: true`, `noEmit: true`, `noUncheckedIndexedAccess: true`, `skipLibCheck: true`
    - Keep the existing `.gitignore` content; add only missing entries (`local/`, `node_modules/` are already present); never add any pattern matching `.kiro`
    - _Requirements: 13.1, 13.2, 13.5, 13.6, 13.7_
  - [x] 1.2 Add `LICENSE` and `README.md` at the repository root
    - `LICENSE`: MIT license text, `Copyright (c) 2026 Muhammed Tijani`
    - `README.md`: title `# Revenant`, tagline "Bring dead BASIC listings back from the grave.", and a short note that `packages/core` holds the BASIC V2 language layer, with the `pnpm install`, `pnpm test` and `pnpm typecheck` commands
    - _Requirements: 13.1_
  - [x] 1.3 Create the `packages/core` package skeleton
    - `packages/core/package.json`: name `@revenant/core`, `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, dev dependencies `typescript`, `vitest`, `fast-check`, `@types/node`; scripts `test` (`vitest run`) and `typecheck` (`tsc --noEmit`)
    - `packages/core/tsconfig.json`: extends `../../tsconfig.base.json`, keeps `strict: true`, includes `src/**/*.ts`, `test/**/*.ts` and `vitest.config.ts`
    - `packages/core/vitest.config.ts`: include `test/**/*.test.ts`, node environment, no watch
    - `packages/core/src/index.ts`: empty barrel placeholder (`export {}`)
    - `packages/core/test/smoke.test.ts`: one trivial test that imports `fast-check` and runs `fc.assert` on a tautology, proving Vitest and fast-check are wired
    - _Requirements: 13.3, 13.4_
  - [x] 1.4 Install dependencies, verify the scaffold and commit it
    - Run `pnpm install` from the root and keep the generated `pnpm-lock.yaml`
    - Run `pnpm --filter @revenant/core test`, `pnpm test` and `pnpm typecheck`; each must exit 0 without waiting for input
    - Run `git check-ignore -v .kiro` and `git check-ignore -v .kiro/specs`; both must print nothing
    - Commit with `git add pnpm-workspace.yaml package.json tsconfig.base.json .gitignore LICENSE README.md pnpm-lock.yaml packages/core` and message `chore: scaffold pnpm workspace and @revenant/core package`
    - _Requirements: 13.2, 13.4, 13.6, 13.7_

- [x] 2. Implement the shared domain types
  - [x] 2.1 Create `packages/core/src/types.ts`
    - Define `ListingLine`, `Candidate`, `LineStatus` (`'VERIFIED' | 'AMBIGUOUS' | 'UNRESOLVED'`), `LineResult` and `DialectPlugin` exactly as in the design's `types.ts` section
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_
  - [x] 2.2 Write compile-time contract tests in `packages/core/test/types.contract.test.ts`
    - Import the types from `../src/types`; use `expectTypeOf` for field types and `// @ts-expect-error` lines for a missing required field and a wrongly typed field on each of `ListingLine`, `Candidate`, `LineResult` and `DialectPlugin`, and for assigning `'DONE'` to `LineStatus`
    - `pnpm typecheck` fails if any `@ts-expect-error` line stops producing an error, which is the check for Req 1.7
    - _Requirements: 1.3, 1.7_

- [x] 3. Implement the token table and shared test generators
  - [x] 3.1 Create `packages/core/src/tokens.ts`
    - Export `PI_TEXT = '\u03C0'`, `TokenEntry`, and `TOKEN_TABLE` as the literal 76-entry list `$80 END` … `$CB GO` from Req 2.1, in ascending byte order
    - Derive `KEYWORD_BY_BYTE` and `KEYWORDS_BY_FIRST_CHAR` (byte order preserved within each bucket) from `TOKEN_TABLE` at module load
    - Export `placeholder(byte)` returning `{$XX}` with two-digit uppercase hex
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 3.2 Create shared fast-check arbitraries in `packages/core/test/arbitraries.ts`
    - `mvpChar` (code points `$20`–`$5F`), `mvpString` (0–80 `mvpChar`), `keywordText` (a `TOKEN_TABLE` spelling, never `PI_TEXT`)
    - `safeLine`: concatenation of `keywordText`, single `mvpChar` other than `"` and `?`, and closed `"…"` segments whose payload may contain `?`; an unterminated quote segment only as the final segment; result truncated or filtered to 0–80 characters
    - `printLine`: like `safeLine` but with `?` allowed anywhere, no `"`, and filtered so the result contains no `DATA` or `REM` substring
    - `prgLines`: 0–100 `{ lineNo, body }` with strictly increasing integer `lineNo` in 0–63999 and bodies of 0–255 bytes in `$01`–`$FF`
    - _Requirements: 10.5, 11.1_
  - [x] 3.3 Write unit tests for the token table in `packages/core/test/tokens.test.ts`
    - Exactly 76 entries, bytes `$80`–`$CB` ascending and contiguous, no repeated spelling, `PI_TEXT` is U+03C0, `placeholder(0xCC) === '{$CC}'`
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

- [x] 4. Implement the tokenizer (crunch)
  - [x] 4.1 Create `packages/core/src/tokenize.ts` with the charset gate and extension point
    - Export `MVP_CHARSET_MIN = 0x20`, `MVP_CHARSET_MAX = 0x5f`, `CharsetError` (fields `offset`, `codePoint`) and `TokenizeOptions` with the optional `escapeHandler` hook
    - Scan the input before crunching and throw `CharsetError` for the first character outside `$20`–`$5F`, producing no bytes; consult `escapeHandler` only at characters outside MVP_Charset, so MVP_Charset input is never affected by it
    - Document the error and the extension point in TSDoc comments
    - _Requirements: 5.1, 5.2, 5.3, 5.6_
  - [x] 4.2 Implement `crunch(text, options?)` as the normal / in-quote / data-tail / rem-tail state machine
    - Normal state: `?` → `$99`; else first keyword in byte order from `KEYWORDS_BY_FIRST_CHAR` whose full spelling matches; else the character's ASCII byte; `"` enters in-quote; `DATA` enters data-tail; `REM` enters rem-tail
    - In-quote copies verbatim until the closing `"` or end of line; data-tail copies verbatim (tracking nested quotes) until a colon outside quotes, emits `$3A` and returns to normal; rem-tail copies verbatim to end of line
    - Spaces emit `$20`; no keyword match spans a space; no abbreviation other than `?`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 5.4, 5.5_
  - [x] 4.3 Add the internal `crunchWithMap(text)` to `tokenize.ts`
    - Returns the bytes plus, per byte, the source offset that produced it and the tokenizer state (normal, quote, data-tail, rem-tail) at that byte; `crunch` is implemented on top of it so both share one code path
    - Not exported from the package barrel; used by `lint.ts`
    - _Requirements: 8.1, 8.12_
  - [x] 4.4 Write property test for verbatim tails in `packages/core/test/properties/p05-verbatim-tails.test.ts`
    - **Property 5: Quote / REM / DATA tails are copied verbatim**
    - Cover the three cases (quote, `REM `, `DATA `) with `mvpString` payloads that contain no closing delimiter for their case
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.8**
  - [x] 4.5 Write property test for charset rejection in `packages/core/test/properties/p06-charset-rejection.test.ts`
    - **Property 6: Charset rejection is precise**
    - Generate MVP_Charset prefixes followed by an offending character (lowercase, `{`, `}`, backtick, `|`, `~`, DEL, `$00`–`$1F` including CR/LF, code points above `$7F` including `π`) and arbitrary tails; assert `offset` and `codePoint` of the first offender; assert all-`mvpString` input never throws `CharsetError`
    - **Validates: Requirements 5.2, 5.3**
  - [x] 4.6 Write tokenizer example tests in `packages/core/test/tokenize.test.ts`
    - Exact bytes for `INPUT#1`, `INPUT A`, `GOTO10`, `GO TO`, `FORT=`, `A=B+1`, `"FOR"`, `DATA PRINT:PRINT`, `REM "A":PRINT`; `?"HI"` equals `PRINT"HI"`; `"?"`, `REM ?`, `DATA ?` keep `$3F`; each of the 76 keywords followed by a letter still crunches the keyword
    - `crunch(s, { escapeHandler })` equals `crunch(s)` for MVP_Charset input and the handler is never called
    - _Requirements: 3.1–3.8, 5.4, 5.5, 5.6_

- [x] 5. Implement the detokenizer and tokenizer round-trip properties
  - [x] 5.1 Create `packages/core/src/detokenize.ts`
    - Single pass with `inQuote` starting false: `$00` stops; `$FF` → `PI_TEXT`; `$01`–`$7F` → its character (`$22` toggles `inQuote`); outside quotes `$80`–`$CB` → `KEYWORD_BY_BYTE` text and `$CC`–`$FE` → `placeholder`; inside quotes `$80`–`$FE` → `placeholder`
    - Never throws; empty body returns `''`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_
  - [x] 5.2 Write property test for detokenizer totality in `packages/core/test/properties/p07-detokenize-totality.test.ts`
    - **Property 7: Detokenizer totality**
    - Arbitrary `Uint8Array` of length 0–255 over `$00`–`$FF`; check no throw, stop at first `$00`, and placeholder rendering inside and outside quotes against an independent per-byte reference
    - **Validates: Requirements 4.6, 4.7**
  - [x] 5.3 Write property test for keyword bijection in `packages/core/test/properties/p04-keyword-bijection.test.ts`
    - **Property 4: Keyword table bijection**
    - Over every `TOKEN_TABLE` entry: `crunch(text)` is exactly `[byte]` and `detokenize([byte])` is `text`
    - **Validates: Requirements 2.5, 4.1**
  - [x] 5.4 Write property test for the source round trip in `packages/core/test/properties/p01-roundtrip-source.test.ts`
    - **Property 1: Tokenizer round trip preserves the source line**
    - `safeLine` generator, `numRuns: 1000`
    - **Validates: Requirements 10.1, 10.5**
  - [x] 5.5 Write property test for the `?` → PRINT round trip in `packages/core/test/properties/p02-roundtrip-question-mark.test.ts`
    - **Property 2: `?`→PRINT round trip**
    - `printLine` generator, `numRuns: 1000`; expected output is the input with every `?` replaced by `PRINT`
    - **Validates: Requirements 10.2, 10.5**
  - [x] 5.6 Write property test for crunch idempotence in `packages/core/test/properties/p03-crunch-idempotence.test.ts`
    - **Property 3: Crunch idempotence**
    - `safeLine` generator, `numRuns: 1000`
    - **Validates: Requirements 10.3, 10.5**
  - [x] 5.7 Write the `?#1` regression test in `packages/core/test/regression.question-hash.test.ts`
    - `crunch('?#1')` is `$99 $23 $31`; `detokenize` of it is `PRINT#1`; `crunch('PRINT#1')` is `$98 $31`, which differs from the first result
    - _Requirements: 10.4_
  - [x] 5.8 Write detokenizer example tests in `packages/core/test/detokenize.test.ts`
    - `$99` → `PRINT`, `$A4` → `TO`, `$FF` → `π` inside and outside quotes, `$CC` → `{$CC}`, `$99` inside quotes → `{$99}`, stop at `$00`, odd quote count stays quoted, empty body → `''`
    - _Requirements: 4.1–4.7_

- [x] 6. Checkpoint: tokenizer and detokenizer
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm typecheck` from the root; both must exit 0
  - Commit with `git add packages/core` and message `feat(core): token table, ROM-faithful tokenizer and detokenizer with property tests`

- [x] 7. Implement PRG assembly and parsing
  - [x] 7.1 Create `packages/core/src/prg.ts` with `assemblePrg`
    - Export `LOAD_ADDRESS`, `PrgLine`, `PrgAssemblyError` (`kind`, `index`, `lineNo`, `bodyOffset`) and `assemblePrg(lines)`
    - Validate all lines first (`range`, `nonincreasing`, `nul-in-body`), then the total length (`overflow` when longer than 38913 bytes), then emit `$01 $08`, each record (link = start + 5 + body length, line number LE, body verbatim, `$00`) and the final `$00 $00`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9_
  - [x] 7.2 Add `parsePrg(image)` to `prg.ts`
    - Export `ParsedPrgLine`, `PrgParseWarning`, `PrgParseResult`, `PrgParseError` (`kind`, `offset`)
    - Read the load address; walk records sequentially from offset 2 ignoring stored links for navigation; stop at a `$0000` link and report `trailingBytes`; throw `PrgParseError` for `short-image`, `link-cutoff`, `lineno-cutoff` and `unterminated-body`
    - Add a `nonstandard-load-address` warning when the load address is not `$0801`, and one `link-mismatch` warning per record whose link differs from `(loadAddress + nextOffset − 2) mod $10000`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x] 7.3 Write property test for line round trip in `packages/core/test/properties/p08-prg-roundtrip-lines.test.ts`
    - **Property 8: PRG round trip preserves line count, numbers, and order**
    - **Validates: Requirements 11.1**
  - [x] 7.4 Write property test for body round trip in `packages/core/test/properties/p09-prg-roundtrip-bodies.test.ts`
    - **Property 9: PRG round trip preserves bodies**
    - **Validates: Requirements 11.2**
  - [x] 7.5 Write property test for link pointers in `packages/core/test/properties/p10-prg-link-pointers.test.ts`
    - **Property 10: Link-pointer formula**
    - Read each link directly from the image bytes, not via `parsePrg`
    - **Validates: Requirements 11.3, 6.2**
  - [x] 7.6 Write property test for image length in `packages/core/test/properties/p11-prg-image-length.test.ts`
    - **Property 11: Image-length formula**
    - **Validates: Requirements 11.4, 6.4, 6.8**
  - [x] 7.7 Write property test for re-assembly identity in `packages/core/test/properties/p12-prg-reassembly.test.ts`
    - **Property 12: Byte-level re-assembly identity**
    - Also assert `parsePrg` returns no warnings and `trailingBytes === 0` for these images
    - **Validates: Requirements 11.5**
  - [x] 7.8 Write property test for assembler rejection in `packages/core/test/properties/p13-prg-assembly-errors.test.ts`
    - **Property 13: Assembler rejection properties**
    - Corrupt a valid `prgLines` value at a random index with (a) a non-integer, negative or above-63999 line number, (b) a line number ≤ its predecessor, or (c) a `$00` inserted into a body; assert `kind`, `index`, `lineNo` and `bodyOffset`
    - **Validates: Requirements 6.5, 6.6, 6.7**
  - [x] 7.9 Write property test for parser truncation in `packages/core/test/properties/p14-prg-truncation.test.ts`
    - **Property 14: Parser truncation errors**
    - Truncate an assembled image to every length shorter than the full image; assert `PrgParseError` with the expected `kind` and `offset` computed from the record layout
    - **Validates: Requirements 7.4**
  - [x] 7.10 Write PRG example tests in `packages/core/test/prg.test.ts`
    - Empty program is `$01 $08 $00 $00` and parses to zero lines; hand-checked one-line and two-line images; a body longer than 88 bytes is kept whole; overflow at 38914 bytes; trailing bytes after the `$0000` link are counted; non-standard load address warning; link-mismatch warning with stored and expected values
    - _Requirements: 6.1–6.9, 7.1–7.7, 11.6_

- [x] 8. Implement the listing-line parser
  - [x] 8.1 Create `packages/core/src/listing.ts`
    - Export `ListingParserConfigError` (`kind`: `empty-alphabet` | `bad-code-length`) and `parseListingLine(raw, codeAlphabet, codeLength)`
    - Validate config first; trim space/tab/CR/LF; return `null` for every rejection case in Req 9.2; otherwise return `{ lineNo, text, code }` with `text` as the exact substring from the second token to the end of the second-to-last token and no `confidence` field
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [x] 8.2 Write property test for the listing round trip in `packages/core/test/properties/p20-listing-roundtrip.test.ts`
    - **Property 20: Listing-parser round trip**
    - Random alphabet and code length 1–8; text tokens with no leading, trailing or doubled whitespace; also check interior runs of spaces are preserved when added
    - **Validates: Requirements 9.1**
  - [x] 8.3 Write property test for the final-token rule in `packages/core/test/properties/p21-listing-final-token.test.ts`
    - **Property 21: Listing-parser final-token rule**
    - **Validates: Requirements 9.4**
  - [x] 8.4 Write listing example tests in `packages/core/test/listing.test.ts`
    - `10 GOTO AB CD`, `10 AB`, `10 PRINT AB X1`, `00010 …` → 10, `64000 X AB` → null, CR/LF inside → null, wrong-case code → null, empty alphabet and code lengths 0, 9 and 1.5 throw `ListingParserConfigError`
    - _Requirements: 9.1, 9.2, 9.4, 9.5_

- [x] 9. Implement the heuristic linter
  - [x] 9.1 Create `packages/core/src/lint.ts` with the issue model, ordering and charset scanners
    - Export `LintSeverity`, `LintCategory`, `LintIssue`, a documented `CATEGORY_ORDER` constant, `lint(text)` and `lintOk(text)`
    - Implement the illegal-character scanner (one error per non-MVP_Charset character anywhere) and the tokenize-failure issue (only when every character is in MVP_Charset and `crunch` throws), sorting by offset then `CATEGORY_ORDER`; `lint` never throws and mutates nothing
    - _Requirements: 8.1, 8.3, 8.6, 8.9, 8.11_
  - [x] 9.2 Add the unterminated-quote and empty-statement scanners to `lint.ts`
    - Use `crunchWithMap` states to classify positions; odd `"` count before any REM tail → one warning at the last such `"`; colon pairs separated only by spaces outside quotes and REM → one warning at the second colon
    - _Requirements: 8.4, 8.7, 8.2_
  - [x] 9.3 Add the unbalanced-parenthesis scanner to `lint.ts`
    - Split statements on colons outside quotes and REM; ignore parentheses in quotes, DATA tails and REM tails; one error per unmatched `)` or `(` at its offset
    - _Requirements: 8.5, 8.2_
  - [x] 9.4 Add the invalid-variable-name scanners to `lint.ts`
    - `$`/`%` not preceded (ignoring spaces) by a letter-led run of non-keyword letters and digits → error at that offset (`A$%`, `12$`, `PRINT$`)
    - Statement-leading variable (at text start, after a colon outside quotes/REM, or after a `THEN`/`LET` token) followed by anything other than the `=` token or `(` → error at that offset or at the text length; `SCORE=1` → offset 2
    - _Requirements: 8.8, 8.10, 8.2_
  - [x] 9.5 Write property test for lint purity in `packages/core/test/properties/p15-lint-purity.test.ts`
    - **Property 15: Lint purity and determinism**
    - Include strings with non-MVP_Charset characters as well as `mvpString`
    - **Validates: Requirements 8.9, 8.1**
  - [x] 9.6 Write property test for no false positives in `packages/core/test/properties/p16-lint-no-false-positives.test.ts`
    - **Property 16: Lint produces no false positives on well-formed lines**
    - Use a dedicated well-formed-line generator (assignments to letter-led variable names containing no keyword spelling, PRINT of quoted strings and balanced parenthesised expressions, REM and DATA tails, joined by single colons) rather than filtering `safeLine`
    - **Validates: Requirements 8.2**
  - [x] 9.7 Write property test for unbalanced parentheses in `packages/core/test/properties/p17-lint-unbalanced-parens.test.ts`
    - **Property 17: Lint detects unbalanced parentheses**
    - **Validates: Requirements 8.5**
  - [x] 9.8 Write property test for illegal characters in `packages/core/test/properties/p18-lint-illegal-characters.test.ts`
    - **Property 18: Lint detects illegal characters**
    - Insert k offending characters at known offsets, including inside quotes, DATA tails and REM tails
    - **Validates: Requirements 8.6**
  - [x] 9.9 Write property test for `lintOk` in `packages/core/test/properties/p19-lint-ok.test.ts`
    - **Property 19: lintOk iff no error issues**
    - Also assert every issue's severity matches its category per Req 8.11 and every offset is in 0..text.length
    - **Validates: Requirements 8.11, 8.1**
  - [x] 9.10 Write lint example tests in `packages/core/test/lint.test.ts`
    - `SCORE=1` → one `invalid-variable-name` error at offset 2; `''`, `:PRINT`, `PRINT:` → `[]`; `PRINT"HI` → one warning; `A=1::B=2` → one `empty-statement` warning; `A$%`, `12$`, `PRINT$` → `invalid-variable-name`; `PRINT"(("` → `[]`; ordering at equal offsets follows `CATEGORY_ORDER`
    - _Requirements: 8.2, 8.4, 8.7, 8.8, 8.10_

- [x] 10. Wire the public entry point
  - [x] 10.1 Replace the placeholder `packages/core/src/index.ts` with the barrel
    - Re-export the types from `types.ts`, `TOKEN_TABLE`, `PI_TEXT`, `KEYWORD_BY_BYTE`, `placeholder`, `crunch`, `CharsetError`, `TokenizeOptions`, MVP_Charset constants, `detokenize`, the PRG API and errors, `parseListingLine`, `ListingParserConfigError`, `lint`, `lintOk` and the lint types; do not export `crunchWithMap`
    - _Requirements: 1.6, 2.5, 9.3_
  - [x] 10.2 Write the package entry test in `packages/core/test/entry.test.ts`
    - Import `ListingLine`, `Candidate`, `LineStatus`, `LineResult`, `DialectPlugin` and the runtime API from `@revenant/core` (package self-reference); build a sample `DialectPlugin` whose `parseListingLine` delegates to `parseListingLine` and whose `tokenize` delegates to `crunch`; `pnpm typecheck` must pass in strict mode
    - _Requirements: 1.6, 9.3_

- [x] 11. Checkpoint: PRG, listing, lint and entry point
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm typecheck` from the root; both must exit 0
  - Commit with `git add packages/core` and message `feat(core): PRG assembler/parser, listing parser, heuristic linter and public entry point`

- [x] 12. Implement the petcat parity test
  - [x] 12.1 Create petcat helpers in `packages/core/test/helpers/petcat.ts`
    - `findPetcat()`: search `process.env.PATH` entries for an executable `petcat` without spawning a shell
    - `toPetcatCase(text)`: lowercase `A`–`Z` everywhere, inside and outside quotes, per `docs/decisions.md`
    - `runPetcat(listing)`: write the listing to a fresh `os.tmpdir()` directory, run `petcat -w2 -o <out.prg> -- <in.lst>` once with `spawnSync` (argument array, 10 s timeout), and return the PRG bytes or throw with exit status, timeout flag and stderr when the exit is non-zero, the run times out, or no PRG is written
    - _Requirements: 12.1, 12.4, 12.5_
  - [x] 12.2 Write property test for petcat parity in `packages/core/test/properties/p22-petcat-parity.test.ts`
    - **Property 22: Petcat parity (differential)**
    - `describe.skipIf(!petcatPath)` with a title that states `petcat not found` so Vitest reports it as skipped
    - `numRuns: 25`; each run generates 1–100 lines with unique ascending line numbers in 0–63999 and 1–80 MVP_Charset characters, biased toward keyword spellings, quotes, `DATA`, `REM` and `?`; one petcat invocation per batch
    - Parse petcat's PRG with `parsePrg`; fail on line count, line number or body mismatch, reporting the first mismatching line's number, text, Tokenizer hex and petcat hex; when petcat's load address is `$0801`, also compare link pointers with `assemblePrg` of the Tokenizer output
    - If a mismatch comes from petcat's input format rather than the Tokenizer (for example leading-space handling after the line number), exclude only that input pattern from the generator and record the finding and evidence in `docs/decisions.md`; never adjust the Tokenizer to match petcat without checking the ROM behaviour in the requirements
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**

- [x] 13. Implement the lint performance test
  - [x] 13.1 Write `packages/core/test/perf/lint.perf.test.ts`
    - Generate 10,000 distinct 80-character MVP_Charset lines with a seeded deterministic generator before timing; time a single-threaded loop of `lint` calls with `performance.now()` and assert under 1000 ms
    - _Requirements: 8.12_

- [x] 14. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm typecheck` from the root; both must exit 0, and the petcat parity test must run (not skip) on this machine
  - Run `git status --porcelain` and confirm nothing under `local/` is listed and `git check-ignore -v .kiro` prints nothing
  - Commit with `git add packages/core docs/decisions.md .kiro/specs/basic-core` and message `test(core): petcat differential parity and lint performance tests`, then `git push origin HEAD`
  - _Requirements: 12.1, 12.3, 13.2, 13.4, 13.6, 13.7_

- [x] 15. Accept spaces before the type suffix in the statement-leading variable check
  - [x] 15.1 Update `scanStatementVariable` in `packages/core/src/lint.ts`
    - After the contiguous run of `Normal` letters and digits, skip `Normal` spaces before accepting an optional `$`/`%` suffix, then continue skipping `Normal` spaces before the `=`/`(` check, so `A $=1`, `A %=1` and `A $ =1` lint clean and the check applies to the first non-space character after the suffix
    - Accept spaces only before the suffix and nothing broader: keep `AB 1=2` reported at the `1` (the `1` is neither a suffix nor `=` nor `(`)
    - Preserve the existing dedupe with `scanTypeSuffix` so `A$%=1` and `A%$=1` still yield exactly one `invalid-variable-name` issue
    - _Requirements: 8.10, 8.8, 8.2_
  - [x] 15.2 Extend the varname scanner tests in `packages/core/test/lint.scanners.varname.test.ts`
    - Add clean cases `A $=1`, `A %=1`, `A $ =1`, `LET A $=1`, `IF X THEN A $=1`; assert `A$%=1` and `A%$=1` each give exactly one `invalid-variable-name` issue; assert `AB 1=2` stays flagged at the `1`
    - _Requirements: 8.10, 8.8_
  - [x] 15.3 Keep Property 16 and the lint examples green, and cover spaces before the suffix
    - Confirm `packages/core/test/lint.test.ts` and `packages/core/test/properties/p16-lint-no-false-positives.test.ts` still pass; extend the well-formed-line generator so it sometimes inserts spaces between a variable name and its `$`/`%` suffix
    - _Requirements: 8.2, 8.10_

- [x] 16. Make the petcat exclusions explicit in the parity test
  - [x] 16.1 Add a named exclusion list to `packages/core/test/properties/p22-petcat-parity.test.ts`
    - Declare one top-level list of exactly the three excluded cases, each `{ id, reason }` with a one-line reason citing its requirement clause: `leading-spaces` (Req 3.6), `print-question-mark` (Req 3.8), `quoted-colon-in-data` (Req 3.3)
    - Drive the leading-space trim and `withoutExcludedPatterns` only through that list; reference the list from the file header comment and from the failure messages so the gap is visible, not silent
    - _Requirements: 12.7, 12.1, 12.2_
  - [x] 16.2 Reclassify the `leading-spaces` exclusion as line framing
    - In `packages/core/test/properties/p22-petcat-parity.test.ts`, change the `leading-spaces` entry's one-line reason to say it is line framing on which petcat and the ROM agree (both discard spaces between the line number and the text), citing Req 3.6 and 9.1; keep `print-question-mark` (Req 3.8) and `quoted-colon-in-data` (Req 3.3) as petcat divergences confirmed on the ROM
    - Update the header PARITY GAP comment to describe the list as two petcat divergences confirmed on the ROM plus one framing rule
    - Update the unit test that checks the entries' reasons to match the new `leading-spaces` reason
    - Keep the leading-space transform and the generator behaviour unchanged; do not change `crunch`
    - _Requirements: 12.7, 3.6, 9.1_

- [x] 17. Verify the three divergences on the C64 ROM in `x64sc`
  - [x] 17.1 Automate the three-case check against `x64sc`
    - The reusable harness is `packages/core/test/helpers/x64sc.ts`, used by the optional test `packages/core/test/x64sc.rom-divergences.test.ts`; it enters each case as a program line in `x64sc`, reads the tokenized bytes in BASIC memory from `$0801` and the `LIST` output from screen RAM at `$0400`, and compares the bytes with the Tokenizer output (for `leading-spaces`, with `crunch` of the framed text after the line number, Req 9.1); CI MUST NOT require VICE, so the test skips when `x64sc` is absent, like the petcat parity test
    - Pass `+logcolorize` to `x64sc` when stdout is not a TTY (VICE 3.10 otherwise segfaults in `log_archdep`)
    - If the ROM disagrees with the Tokenizer on any case, stop and report; do not silently change the Tokenizer
    - _Requirements: 12.8, 3.3, 3.6, 3.8_
  - [x] 17.2 Record the evidence in `docs/decisions.md`
    - For each case record the input, the emulator bytes, the Tokenizer bytes, the `LIST` output, the VICE version and how the run was automated
    - Record the framing conclusion for case (a): on x64sc, VICE 3.10, stock ROMs, `10  PRINT` stores `$99` and `20   A=1` stores `$41 $B2 $31`, so the ROM line-entry routine discards spaces between the line number and the text before crunching, as petcat does; `crunch('  PRINT')` gives `$20 $20 $99`, but `parseListingLine` (Req 9.1) removes those spaces, so the ROM bytes equal `crunch` of the framed text; cases (b) `?`→PRINT and (c) quoted colon in DATA match the Tokenizer on the ROM and petcat is the one that differs
    - Correct the existing "x64sc flags verified" entry: VICE 3.10 segfaults (in `log_archdep`) without `+logcolorize` when stdout is not a TTY, and a `-limitcycles` run exits with status 1
    - _Requirements: 12.8_

- [-] 18. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm typecheck` from the root; both must exit 0, and the petcat parity test must run (not skip) on this machine
  - Run `git status --porcelain` and confirm nothing under `local/` is listed and `git check-ignore -v .kiro` prints nothing
  - Commit with `git add packages/core docs/decisions.md .kiro/specs/basic-core` (add `tools/` as well if a verification script was created) and message `fix(core): accept spaces before type suffix; explicit petcat exclusions verified on ROM`, then `git push origin HEAD`
  - _Requirements: 8.10, 12.7, 12.8_

## Notes

- Property-test sub-tasks are required (no `*`) because PBT evidence is a project deliverable; each property lives in its own `test/properties/pNN-*.test.ts` file.
- Sub-tasks marked `*` are optional example unit tests; the property tests, the `?#1` regression test, the type-contract tests, the petcat parity test and the performance test are required because they verify acceptance criteria directly.
- `crunchWithMap` stays internal; lint uses it so issue offsets refer to source characters.
- Commits happen at tasks 1.4, 6, 11, 14 and 18; tasks 14 and 18 push.
- Tasks 1–14 are complete and pushed; tasks 15–18 add the 8.10 space-before-suffix rule, the explicit petcat exclusion list, and the one-time ROM confirmation of the exclusions. Task 17's `x64sc` verification is a recorded check, not a CI test.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2.1", "3.1"] },
    { "id": 4, "tasks": ["2.2", "3.2", "3.3", "4.1"] },
    { "id": 5, "tasks": ["4.2"] },
    { "id": 6, "tasks": ["4.3"] },
    { "id": 7, "tasks": ["4.4", "4.5", "4.6", "5.1"] },
    { "id": 8, "tasks": ["5.2", "5.3", "5.4", "5.5", "5.6", "5.7", "5.8"] },
    { "id": 9, "tasks": ["6"] },
    { "id": 10, "tasks": ["7.1", "8.1", "9.1"] },
    { "id": 11, "tasks": ["7.2", "8.2", "8.3", "8.4", "9.2"] },
    {
      "id": 12,
      "tasks": ["7.3", "7.4", "7.5", "7.6", "7.7", "7.8", "7.9", "7.10", "9.3"]
    },
    { "id": 13, "tasks": ["9.4"] },
    { "id": 14, "tasks": ["9.5", "9.6", "9.7", "9.8", "9.9", "9.10"] },
    { "id": 15, "tasks": ["10.1"] },
    { "id": 16, "tasks": ["10.2"] },
    { "id": 17, "tasks": ["11"] },
    { "id": 18, "tasks": ["12.1", "13.1"] },
    { "id": 19, "tasks": ["12.2"] },
    { "id": 20, "tasks": ["14"] },
    { "id": 21, "tasks": ["15.1", "16.1", "17.1"] },
    { "id": 22, "tasks": ["15.2", "15.3", "16.2", "17.2"] },
    { "id": 23, "tasks": ["18"] }
  ]
}
```

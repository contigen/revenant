# Requirements Document

## Introduction

The `checksum-engine` feature adds the first concrete BASIC dialect to project Revenant: `compute-c64-proofreader-2`, the checksum scheme used by COMPUTE!'s "The New Automatic Proofreader for Commodore" (COMPUTE! issue 70, March 1986, page 91). It lives in a new `@revenant/dialects` workspace package and implements the `DialectPlugin` interface exported by `@revenant/core`, supplying the per-publication checksum function, code alphabet, OCR confusion sets, listing-line parser, and tokenizer that the later OCR and repair-loop specs depend on to verify and repair a photographed type-in listing.

The checksum algorithm is only partially documented in the magazine. The published behaviour is treated as fixed requirements; the parts the magazine leaves unspecified are treated as unknowns that the implementation MUST resolve empirically against an oracle rather than against a guess. The oracle is the genuine Proofreader machine-language routine, installed and run inside VICE's `x64sc` emulator, driven by a harness package at `tools/oracle` that types test lines and reads the displayed checksum from screen RAM. A clean-room algorithm study disassembles the installed routine from emulator memory and records the recovered algorithm in the developer's own words in `docs/algorithm.md`; no magazine listing text, disassembly, or machine-language binary is ever committed.

Correctness is verified primarily with `fast-check` property tests: agreement between the TypeScript checksum and the oracle, the documented space rule, transposition sensitivity, and a generic plugin-conformance suite that every `DialectPlugin` must pass. A save hook re-runs the oracle-backed tests whenever a checksum source file changes.

This spec deliberately excludes the OCR image pipeline, the candidate repair search, and the general emulator bridge (a later spec). Its MVP input is plain printable uppercase BASIC with no PETSCII control or graphics characters and no keyword abbreviations, matching the `basic-core` MVP, except that the checksum behaviour for the `?` abbreviation of `PRINT` is specified because abbreviations change the printed code.

A hard stop rule governs the whole feature: if the Proofreader cannot be obtained or run, or if the TypeScript checksum cannot be made to agree with the oracle within roughly six hours of effort, work stops and the human is asked before any fallback dialect is built.

## Glossary

- **Core_Package**: The existing `@revenant/core` workspace package (`packages/core`) that exports `DialectPlugin`, `ListingLine`, `parseListingLine`, `crunch`, `assemblePrg`, `parsePrg`, `lint`, `lintOk`, and the shared types.
- **Dialect_Package**: The new `@revenant/dialects` workspace package at `packages/dialects` that holds one subdirectory per dialect and exports each dialect's `DialectPlugin`.
- **Proofreader_Dialect**: The `DialectPlugin` with `id` `compute-c64-proofreader-2`, implementing the COMPUTE! New Automatic Proofreader checksum scheme for the Commodore 64, located at `packages/dialects/compute-c64-proofreader-2`.
- **Proofreader**: COMPUTE!'s "The New Automatic Proofreader for Commodore" (COMPUTE! issue 70, March 1986, page 91), a machine-language routine that wedges into the C64 ROM CRUNCH vector and displays a two-letter checksum each time a line is entered.
- **Proofreader_Loader**: The short BASIC program published in the article that pokes the Proofreader machine-language routine into memory, prints `PROOFREADER ACTIVE`, and erases its own BASIC with `NEW`.
- **Proofreader_Code**: The two-letter checksum the Proofreader displays in reverse video at the top-left of the screen for the most recently entered line.
- **Checksum_Function**: The `checksum(lineNo, text)` member of Proofreader_Dialect that returns the Proofreader_Code the Proofreader would display for a line with that line number and typed text.
- **Code_Alphabet**: The string of characters that can appear in a Proofreader_Code, derived from the Algorithm_Study, assigned to the Proofreader_Dialect's `codeAlphabet`.
- **Code_Length**: The number of characters in a Proofreader_Code (two, per the article).
- **Confusion_Sets**: The data map, stored in a dedicated data file, from a source character to the characters OCR may confuse it with, assigned to the Proofreader_Dialect's `confusionSets`.
- **Listing_Layout**: Revenant's own typeset layout for a printed listing line: the decimal line number, a single space, the program text, and the Proofreader_Code in a trailing column that is not part of the typed text.
- **Oracle_Harness**: The `@revenant/oracle` package at `tools/oracle` that boots `x64sc`, installs and runs the Proofreader, types batches of test lines, and reads each displayed Proofreader_Code from screen RAM.
- **Oracle_Code**: A Proofreader_Code read back from the Oracle_Harness for a given line number and text.
- **Algorithm_Study**: The clean-room investigation that disassembles the installed Proofreader routine from emulator memory, resolves the Unknown_Facts, and records the algorithm in the developer's own words in `docs/algorithm.md`.
- **Known_Facts**: The checksum behaviours stated explicitly in the article (listed in Requirement 3).
- **Unknown_Facts**: The checksum details the article does not state, which the Algorithm_Study resolves (listed in Requirement 3).
- **x64sc**: VICE's cycle-exact Commodore 64 emulator, used headless, driven through its `-keybuf` keyboard buffer and text remote monitor, as in `packages/core/test/helpers/x64sc.ts`.
- **Save_Hook**: The Kiro hook, stored under `.kiro/hooks/`, that runs the oracle-agreement, space-rule, and transposition tests when a checksum source file is saved.
- **Evidence_Log**: The file `docs/kiro-log.md`, an append-only record of Kiro-assisted work entries.
- **Decisions_Log**: The existing file `docs/decisions.md`, the project's dated decision record.
- **MVP_Charset**: The Core_Package MVP input set: ASCII code points `$20`–`$5F` inclusive (space through underscore), excluding lowercase letters, PETSCII control and graphics characters, and keyword abbreviations.
- **Local_Only_Artifact**: Any of the transcribed Proofreader_Loader (`local/proofreader.bas`), a disassembly of the Proofreader, the Proofreader machine-language binary, emulator screenshots or memory dumps, or any Commodore ROM image; each is kept under `local/` or a temporary directory and never committed.
- **Stop_Rule**: The gate (handoff G1) that halts the feature and asks the human when the Proofreader is unobtainable or the Checksum_Function cannot be made to agree with the oracle within roughly six hours of effort.

## Requirements

### Requirement 1: Dialect package scaffolding

**User Story:** As a developer of later Revenant specs, I want a `@revenant/dialects` workspace package wired into the build, so that dialect plugins are type-checked and tested alongside the rest of the project.

#### Acceptance Criteria

1. THE Dialect_Package SHALL exist at `packages/dialects` with a `package.json` named `@revenant/dialects`, declared as an ES module (`"type": "module"`), private, with a root `exports` entry, `@revenant/core` as a dependency, and `vitest` and `fast-check` as dev dependencies.
2. THE Dialect_Package SHALL provide a `tsconfig.json` that extends `../../tsconfig.base.json` with strict checking kept on, and a Vitest configuration that runs tests once in non-watch mode.
3. THE Dialect_Package SHALL provide `test` and `typecheck` scripts, such that `pnpm --filter @revenant/dialects test` runs its Vitest suite once and exits 0 when all tests pass and non-zero otherwise.
4. WHEN a developer runs `pnpm test` from the repository root, THE Dialect_Package test script SHALL run as part of the workspace run without waiting for input.
5. WHEN a developer runs `pnpm typecheck` from the repository root, THE Dialect_Package SHALL be type-checked as part of the workspace run with zero type errors.
6. THE Dialect_Package setup SHALL preserve the existing root `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json`, and `.gitignore`, adding only entries that are missing, and SHALL rely on the existing `packages/*` workspace glob so that `packages/dialects` is discovered without adding a deeper glob.
7. THE Proofreader_Dialect SHALL be located under `packages/dialects/compute-c64-proofreader-2`, and the Dialect_Package root export SHALL re-export the Proofreader_Dialect's `DialectPlugin` value.

### Requirement 2: Proofreader dialect plugin conformance

**User Story:** As a developer, I want `compute-c64-proofreader-2` to implement the shared `DialectPlugin` contract, so that the pipeline can parse, verify, and tokenize COMPUTE! C64 listings through one interface.

#### Acceptance Criteria

1. THE Proofreader_Dialect SHALL export a value that satisfies the Core_Package `DialectPlugin` interface under strict TypeScript compilation, with `id` equal to the string `compute-c64-proofreader-2` and `emulatorProfile` equal to the string literal `c64`.
2. THE Proofreader_Dialect SHALL set `codeAlphabet` to the Code_Alphabet determined by the Algorithm_Study, a non-empty string whose characters are the only characters any Proofreader_Code can contain.
3. THE Proofreader_Dialect SHALL implement `parseListingLine(raw)` by delegating to the Core_Package `parseListingLine` with this dialect's `codeAlphabet` and Code_Length, and SHALL return the resulting `ListingLine` or `null` unchanged.
4. THE Proofreader_Dialect SHALL implement `tokenize(text)` by delegating to the Core_Package `crunch`, returning its token bytes for MVP_Charset input.
5. THE Proofreader_Dialect SHALL implement `checksum(lineNo, text)` to return a string of exactly Code_Length characters, each of which is a member of `codeAlphabet`.
6. WHEN `checksum(lineNo, text)` is called twice with equal `lineNo` and equal `text`, THE Checksum_Function SHALL return equal strings, perform no input or output, and leave no state shared between calls (determinism and purity).
7. WHEN `parseListingLine` returns a non-null `ListingLine` for a raw Listing_Layout line, THE Proofreader_Dialect SHALL guarantee that formatting that line's `lineNo`, `text`, and `code` back into the Listing_Layout form and parsing it again yields an equal `lineNo`, `text`, and `code` (round-trip over the Listing_Layout).
8. IF `checksum(lineNo, text)` is called with a `lineNo` outside the range 0–63999 or with `text` containing a character outside MVP_Charset, THEN THE Checksum_Function SHALL signal a documented error identifying the offending line number or the 0-based offset and code point of the first offending character, and SHALL return no code.

### Requirement 3: Proofreader checksum behaviour

**User Story:** As a developer, I want the checksum computation specified from the documented Proofreader behaviour while its undocumented details are resolved against the real routine, so that the implementation is faithful rather than guessed.

#### Acceptance Criteria

1. THE Checksum_Function SHALL compute the Proofreader_Code from the line as typed, before the line is tokenized, so that it operates on the typed source characters and not on token bytes (Known_Fact: the Proofreader wedges into CRUNCH and runs before tokenization).
2. THE Checksum_Function SHALL seed a two-byte running total from the current line number's low byte and high byte before scanning any text (Known_Fact: the checksum is initialised to the low-byte and high-byte values of the line number).
3. WHILE scanning the typed text, THE Checksum_Function SHALL, for each counted character, multiply the character's value by its position and add the product to the two-byte running total (Known_Fact: each character's value is multiplied by its position and accumulated).
4. WHILE scanning the typed text outside quotation marks, THE Checksum_Function SHALL ignore space characters, so that adding or removing spaces outside quotation marks does not change the Proofreader_Code (Known_Fact: spaces outside quotes are ignored).
5. WHILE scanning the typed text inside quotation marks, THE Checksum_Function SHALL count space characters, so that changing spaces inside quotation marks can change the Proofreader_Code (Known_Fact: spaces inside quotes are significant).
6. THE Checksum_Function SHALL combine the two bytes of the running total with an exclusive-or operation and render the result as a Proofreader_Code of Code_Length characters over the Code_Alphabet (Known_Fact: the two bytes are XORed and shown as two letters).
7. THE Checksum_Function SHALL treat a keyword abbreviation and its full spelling as different typed text, so that the `?` abbreviation and the full `PRINT` keyword can produce different Proofreader_Codes (Known_Fact: the Proofreader does not accept abbreviations; it runs before CRUNCH expands them).
8. WHERE the article does not state a detail, THE Checksum_Function SHALL resolve that Unknown_Fact to match the Oracle rather than a guess; the Unknown_Facts are: (a) whether the line-number digits are also scanned as text characters; (b) whether character position ignores skipped spaces and whether it is 0-based or 1-based; (c) the overflow or modulus behaviour of the two-byte running total; (d) the exact mapping from the XORed byte to the Code_Length characters and the full Code_Alphabet; and (e) the position of the printed code in the original magazine layout, which does not constrain the Listing_Layout.
9. THE requirements of this feature SHALL NOT fix any value for an Unknown_Fact; instead THE Checksum_Function SHALL be required to agree with the Oracle (Requirement 9), and the design SHALL record the hypotheses tested for each Unknown_Fact.

### Requirement 4: Confusion sets data

**User Story:** As a developer of the repair loop, I want the OCR confusion sets stored as data, so that the repair search can expand likely misreadings without code changes.

#### Acceptance Criteria

1. THE Confusion_Sets SHALL be defined in a dedicated data file under `packages/dialects/compute-c64-proofreader-2`, separate from the Checksum_Function implementation, and assigned to the Proofreader_Dialect's `confusionSets`.
2. THE Confusion_Sets SHALL be a record mapping each source character to an array of the characters OCR may confuse with it, and SHALL at minimum include the starter mappings: `0` with `O`, `D`, `Q`; `1` with `I`, `l`, `|`, `7`; `5` with `S`; `8` with `B`; `2` with `Z`; `6` with `G`; `,` with `.`, `;`; `:` with `;`; and `"` with `'`.
3. THE Confusion_Sets data file SHALL contain only Revenant's own data and SHALL NOT embed any text copied from the Proofreader listing or the magazine.
4. WHERE a later spec tunes the Confusion_Sets, THE data file SHALL be editable without changing the Checksum_Function or the Proofreader_Dialect wiring.

### Requirement 5: Listing layout

**User Story:** As a developer typesetting our own listings, I want a documented listing layout, so that the parser and the eventual OCR agree on where the code sits.

#### Acceptance Criteria

1. THE Listing_Layout SHALL be documented in the design as: a decimal line number, a single space, the program text, and the Proofreader_Code as a trailing token separated from the text by whitespace, with the code in a column that is not part of the typed text.
2. WHEN a Listing_Layout line is parsed by the Proofreader_Dialect's `parseListingLine`, THE Proofreader_Dialect SHALL assign the trailing code token to `code` and the text between the line number and the code token to `text`, consistent with the Core_Package `parseListingLine` final-token rule.
3. THE Listing_Layout SHALL restrict MVP listings to program text drawn only from MVP_Charset, with no PETSCII control or graphics characters and no keyword abbreviations other than the `?`/`PRINT` case that the checksum specification covers.
4. THE design SHALL state that the printed-code position in the original magazine layout (Unknown_Fact e) does not constrain the Listing_Layout, which is Revenant's own.

### Requirement 6: Proofreader acquisition

**User Story:** As the agent running this feature, I want to obtain and run the genuine Proofreader, so that there is an oracle to verify the checksum against.

#### Acceptance Criteria

1. THE acquisition task SHALL fetch the article page at the COMPUTE! URL and transcribe the Proofreader_Loader BASIC listing into `local/proofreader.bas`.
2. THE acquisition task SHALL confirm that `local/` is matched by the repository `.gitignore` so that `local/proofreader.bas` is never committed, before writing or running it.
3. WHEN the transcribed Proofreader_Loader is run in x64sc on the Commodore 64 path, THE acquisition task SHALL correct transcription errors until the program prints `PROOFREADER ACTIVE` and installs the machine-language routine, ignoring any old-format checksums printed beside the loader's own lines.
4. WHERE the Proofreader_Loader detects the host computer type, THE acquisition task SHALL use the Commodore 64 branch and ignore the 128, VIC-20, Plus/4, and 16 branches.
5. IF the article page cannot be fetched or parsed, or the Proofreader_Loader cannot be made to print `PROOFREADER ACTIVE` after correcting transcription errors, THEN THE acquisition task SHALL stop and ask the human rather than fabricating a loader or a checksum.
6. THE acquisition task SHALL NOT commit `local/proofreader.bas` or any other Local_Only_Artifact.

### Requirement 7: Algorithm study and documentation

**User Story:** As a developer, I want a clean-room record of the checksum algorithm, so that the implementation and the unknowns are documented without copying protected code.

#### Acceptance Criteria

1. THE Algorithm_Study SHALL disassemble the installed Proofreader routine from emulator memory using the project's own 6502 knowledge and the x64sc monitor, keeping the disassembly and any binary only under `local/` or a temporary directory.
2. THE Algorithm_Study SHALL record the recovered algorithm in `docs/algorithm.md` as a behaviour description in the developer's own words, containing no pasted machine-language code, DATA statements, or magazine listing text.
3. THE Algorithm_Study SHALL resolve each Unknown_Fact (a)–(e) of Requirement 3.8 and record the resolution and its evidence.
4. WHERE a steering file `.kiro/steering/dialect-compute-c64.md` exists, THE Algorithm_Study SHALL update it with the resolved algorithm summary; otherwise THE Algorithm_Study SHALL create it.
5. THE Algorithm_Study SHALL record the decisions it reaches in the Decisions_Log (`docs/decisions.md`) with date and evidence.
6. THE `docs/algorithm.md` file and the steering file SHALL NOT contain any Local_Only_Artifact content.

### Requirement 8: Oracle harness

**User Story:** As a developer, I want an automated oracle that returns the Proofreader's own checksum for a line, so that the TypeScript checksum can be tested against ground truth.

#### Acceptance Criteria

1. THE Oracle_Harness SHALL exist as the `@revenant/oracle` package at `tools/oracle`, discovered by the existing `tools/*` workspace glob, depending on `@revenant/core`.
2. WHEN the Oracle_Harness runs, THE Oracle_Harness SHALL boot a headless x64sc, install and run the Proofreader from `local/proofreader.bas`, and wait until `PROOFREADER ACTIVE` appears before typing any test line.
3. WHEN the Oracle_Harness submits a line number and typed text, THE Oracle_Harness SHALL enter the line as if typed, let the Proofreader run, and read the displayed Proofreader_Code from screen RAM, returning it as the Oracle_Code for that line.
4. THE Oracle_Harness SHALL process many test lines within a single emulator session for speed, rather than booting one emulator per line.
5. THE Oracle_Harness SHALL enforce a hard wall-clock timeout per session and terminate the emulator on any failure, so that a session can never hang.
6. IF `local/proofreader.bas` is absent or x64sc is not on `PATH`, THEN the Oracle_Harness and every test that depends on it SHALL be reported as skipped with a clear message, not failed.
7. WHEN the Oracle_Harness passes `x64sc` an invocation whose stdout is not a TTY, THE Oracle_Harness SHALL include the `+logcolorize` flag, because VICE 3.10 otherwise crashes in `log_archdep`.
8. THE Oracle_Harness SHALL pass `x64sc` only the characters of MVP_Charset for the typed text, encoding uppercase BASIC letters to the PETSCII bytes the real routine sees, as the existing x64sc harness does.

### Requirement 9: Correctness properties as tests

**User Story:** As a developer, I want property-based tests covering oracle agreement, the space rule, transposition sensitivity, and plugin conformance, so that the checksum is validated across many inputs rather than a few examples.

#### Acceptance Criteria

1. WHEN the Oracle_Harness is available, THE oracle-agreement test SHALL generate BASIC lines of MVP_Charset text with line numbers in 0–63999 and assert that `checksum(lineNo, text)` equals the Oracle_Code for the same line, batching many lines per emulator session and choosing the number of generated cases to fit the session time budget.
2. IF the Oracle_Harness is unavailable, THEN the oracle-agreement test SHALL be reported as skipped, not failed.
3. THE space-rule test SHALL assert that adding or removing space characters outside quotation marks never changes `checksum(lineNo, text)`, and that the inside-quotation-mark behaviour matches the resolved algorithm (spaces inside quotation marks are counted), stating the rule precisely rather than approximately.
4. THE transposition test SHALL swap two adjacent different characters of a generated line and assert that `checksum` changes in the large majority of cases, with a collision threshold calibrated from observed data and every observed collision logged; THE transposition test SHALL compute the collision rate from its own runs and SHALL NOT hard-code a fabricated rate.
5. THE plugin-conformance test SHALL be a generic suite, runnable against any `DialectPlugin`, that for the plugin's own declared checksum asserts: every produced code consists only of `codeAlphabet` characters and has the declared Code_Length; `parseListingLine` round-trips a formatted `${lineNo} ${text} ${code}` line; `tokenize` equals Core_Package `crunch` for MVP_Charset text; and `checksum` is deterministic and pure.
6. THE plugin-conformance test SHALL run against the Proofreader_Dialect as one instance of the generic suite.
7. THE unit tests SHALL include hand-checked example lines whose expected Proofreader_Codes are taken from recorded Oracle runs, each annotated with its provenance, and SHALL NOT invent expected codes.
8. Each property-based test SHALL use `fast-check`, SHALL be tagged with a comment naming the feature and property, and SHALL live in its own `test/properties/pNN-*.test.ts` file within the package that owns it.

### Requirement 10: Save hook

**User Story:** As a developer, I want the oracle-backed tests to re-run when I change a checksum file, so that a regression is caught immediately.

#### Acceptance Criteria

1. THE Save_Hook SHALL be a Kiro hook file under `.kiro/hooks/` in the valid v1 schema (a `version` of `v1` and a `hooks` array whose entry has a `name`, a `trigger`, an optional `matcher`, and an `action`).
2. THE Save_Hook SHALL use a file-save trigger with a matcher that matches saved files under `packages/dialects/**` whose name begins with `checksum`.
3. WHEN a file matching the Save_Hook matcher is saved, THE Save_Hook SHALL run the oracle-agreement, space-rule, and transposition tests through its command action.
4. THE Save_Hook command SHALL be chosen so that, when the Oracle_Harness is unavailable, the oracle-agreement test skips rather than fails, so that the hook does not block work on a machine without the emulator.

### Requirement 11: Stop rule

**User Story:** As the human owner, I want an explicit gate when the oracle cannot be obtained or matched, so that no fabricated fallback is built without my approval.

#### Acceptance Criteria

1. IF the Proofreader cannot be obtained or run (Requirement 6.5), THEN the feature SHALL stop at a documented task gate and ask the human, and SHALL NOT proceed to build a fallback dialect.
2. IF the Checksum_Function cannot be made to agree with the Oracle within roughly six hours of effort, THEN the feature SHALL stop at the Stop_Rule gate and report the state to the human.
3. THE fallback "Revenant-Check" project-own dialect SHALL be built only after explicit human approval, and SHALL NOT be created by this feature's tasks before that approval.
4. THE Stop_Rule SHALL be expressed as an explicit task in the task list, not only as prose.

### Requirement 12: Legal and provenance

**User Story:** As the project owner, I want the protected material kept out of the repository, so that the project's history stays clean of third-party code and ROMs.

#### Acceptance Criteria

1. THE feature SHALL never commit any Local_Only_Artifact: `local/proofreader.bas`, any Proofreader disassembly, the Proofreader machine-language binary, emulator memory dumps or screenshots, or any Commodore ROM image.
2. THE repository `.gitignore` SHALL continue to match `local/`, and the feature SHALL verify with `git check-ignore` that `local/proofreader.bas` is ignored before writing it.
3. WHEN the feature completes, `git log --all` SHALL contain no Local_Only_Artifact, and `git status --porcelain` SHALL list nothing under `local/`.
4. THE property and unit tests SHALL NOT embed real Proofreader listing text; test corpus content SHALL be Revenant's own generated or hand-written BASIC only.
5. THE committed files `docs/algorithm.md`, the steering file, and the Confusion_Sets data file SHALL contain only the developer's own words and data, with no pasted listing, DATA statements, or disassembly.

### Requirement 13: Evidence log and delivery

**User Story:** As the project owner, I want a truthful record of the Kiro-assisted work and a clean push, so that the hackathon evidence is real and the work is delivered.

#### Acceptance Criteria

1. THE feature SHALL append at least one entry to the Evidence_Log (`docs/kiro-log.md`) using the template heading `## <date> — <phase/task>` with the bullets: Kiro feature used, What I asked, What Kiro produced, What went wrong or surprised me, and Evidence.
2. THE Evidence_Log entries SHALL be written from real results only and SHALL NOT fabricate outcomes.
3. THE feature SHALL make checkpoint commits at documented points and SHALL finish with `git push origin HEAD`, never a force push.
4. WHEN the feature's tasks complete, `pnpm test` and `pnpm typecheck` from the repository root SHALL include the Dialect_Package and the Oracle_Harness and SHALL exit 0, with oracle-dependent tests skipping cleanly when the emulator or loader is absent.

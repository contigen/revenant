# Requirements Document

## Introduction

The `repair-loop` feature builds the checksum-guided repair engine that sits between OCR and the emulator in App A (handoff §6.3; Appendix A spec 03 items 2–5, 7 and 8; Appendix B "Repair soundness" and "Minimal repair").

The engine takes the raw OCR lines of one listing page and a dialect plugin. For each line it splits the line number, the program text and the printed checksum code, tolerating common OCR confusions in each part. It then searches for the fewest character substitutions, drawn only from the dialect's static confusion map, that make the dialect's checksum of the line equal the printed code and make the text pass lint. A page pass removes candidates whose line numbers cannot fit a strictly increasing sequence. Each line ends as `VERIFIED`, `AMBIGUOUS` or `UNRESOLVED`, with ranked candidates and the data for a confidence note. A person can pick a candidate, edit a line (the edit is re-checked by checksum) or exclude a non-listing line. When the recovered program fails to boot with an error such as `?SYNTAX  ERROR IN 120`, the engine reopens the named line (and neighbouring `DATA` lines where relevant) and demotes the candidate that was chosen.

The engine is a new pure package, `@revenant/repair` (`packages/repair`). The later `ocr-adapters` spec produces `RawLine` values and calls `repairPage`; the `apps` spec renders the result. A seeded, clearly labelled synthetic noise injector over `corpus/truth.json` drives an integration test that reports recovery counts; those counts are synthetic and are not a G1 (real-photo) result.

Out of scope: OCR and image handling, the UI, the emulator bridge, a `pnpm revenant repair` command, and every error kind listed in Requirement 4.9.

### Assumptions

- **R1 (package placement):** the engine is its own package, `@revenant/repair`, depending on `@revenant/core` only. The dialect arrives as a `DialectPlugin` argument; `@revenant/dialects` is a dev dependency used by tests. `@revenant/core` stays limited to types, tokenizer, PRG and lint, and the later `ocr-adapters` spec depends on `@revenant/repair` without pulling search code into core.
- **R2 (code length):** `DialectPlugin` has no code-length field. The engine takes the Code_Length to be the length of `dialect.checksum(0, '')`, which is 2 for `compute-c64-proofreader-2`.
- **R3 (incremental checksum):** the fast path needs the dialect to describe its checksum as a weighted sum. `@revenant/core` gains an optional `linearChecksum` member on `DialectPlugin`; `compute-c64-proofreader-2` provides it, following `docs/algorithm.md`. Without it the engine calls `dialect.checksum` for every reading and gives the same results.
- **R4 (case):** MVP_Charset has no lowercase letters, so the engine reads a lowercase ASCII letter as its uppercase form at no edit cost, while still offering the confusion-map members of the lowercase letter (so `l` can become `1`).
- **R5 (confidence):** confidence never adds candidates; repair candidates come only from the static confusion map (`tech.md`). Confidence only ranks candidates and, when a threshold is given, removes high-confidence positions from the search.
- **R6 (status from the best level):** the status depends only on the candidates at the lowest edit count. Candidates found one level above are kept as ranked alternatives. A level of `n` readings is expected to contain about `n / 256` chance matches, so counting them toward the status would make almost every repaired line `AMBIGUOUS`.
- **R7 (boot errors):** the error name and line number are read from C64 screen text of the form `?<NAME>  ERROR IN <lineNo>`. A `READ` of a bad `DATA` item reports the `DATA` line's number, and `?OUT OF DATA` reports the `READ` line's number. The design marks the first claim as a VERIFY item.
- **R8 (confusion-map tuning):** the feature adds the symmetric pairs `O`↔`D` and `O`↔`Q` to the dialect's Confusion_Sets, so that a code letter `D` or `Q` misread as `O` can be repaired. This is a data-only change recorded in the Decisions_Log.

## Glossary

- **Repair_Engine**: the new `@revenant/repair` workspace package at `packages/repair`. It performs no file, network or clock I/O.
- **Dialect**: a `DialectPlugin` from `@revenant/core`, such as `computeC64Proofreader2` from `@revenant/dialects`.
- **Confusion_Sets**: the Dialect's `confusionSets` record. The Repair_Engine uses only keys and members that are one UTF-16 code unit long.
- **Code_Alphabet**: the Dialect's `codeAlphabet` (`ABCDEFGHJKMPQRSX` for `compute-c64-proofreader-2`).
- **Code_Length**: the length of `dialect.checksum(0, '')` (assumption R2).
- **Code_Space**: the number of possible codes, the Code_Alphabet length raised to the power Code_Length (256 for `compute-c64-proofreader-2`).
- **MVP_Charset**: ASCII `$20`–`$5F`, as exported by `@revenant/core` (`MVP_CHARSET_MIN`, `MVP_CHARSET_MAX`).
- **Raw_Line**: `{ text: string; confidence?: readonly number[] }`, one OCR line holding the line number, the program text and the printed code. `confidence`, when present, has one value from 0 to 1 per UTF-16 code unit of `text`.
- **Normalised_Text**: the Raw_Line `text` with every whitespace character replaced by one space and every ASCII letter `a`–`z` replaced by its uppercase form. Each character keeps its index.
- **Line_Number_Token**, **Code_Token**, **Text_Field**: after trimming spaces at both ends of the Normalised_Text, the first run of non-space characters, the last run of non-space characters, and the exact substring from the start of the second run to the end of the second-to-last run (empty when there are exactly two runs).
- **Reading**: the result of splitting a Raw_Line: the Line_Number_Token, the Text_Field and the Code_Token as strings, with each character's raw index.
- **Allowed_Set**: the characters a position may hold in a Candidate: ASCII digits for the Line_Number_Token, the Code_Alphabet for the Code_Token, MVP_Charset for the Text_Field.
- **Alternatives**: for one position, the members of the Confusion_Sets entries for the raw character and for its Normalised_Text character that are in the position's Allowed_Set and differ from the Normalised_Text character, sorted by UTF-16 code unit.
- **Forced_Position**: a position whose Normalised_Text character is not in its Allowed_Set. Every Candidate changes it.
- **Uncertain_Position**: a Forced_Position, or a position with at least one Alternative that the confidence threshold does not exclude (Requirement 5.4).
- **Assignment**: one choice of a character for every Uncertain_Position (the Reading's character or one of its Alternatives), giving a candidate line number, text and code.
- **Edit_Count**: the number of positions where an Assignment's character differs from the Normalised_Text character.
- **Evaluation**: one checksum computation for one candidate line number and text, during the search.
- **Search_Budget**: the `maxCandidates` option, the most Evaluations the search may perform for one line (default 50,000).
- **Survivor**: an Assignment whose line number has no leading zero and is at most 63999, whose text does not start with a digit, whose checksum equals its code, and whose text passes `lintOk` from `@revenant/core`.
- **Level**: all Assignments with the same Edit_Count.
- **Best_Level**: the lowest Level that contains a Survivor.
- **Complete_Level**: the highest Level `L` such that the search evaluated every Assignment with an Edit_Count of `L` or less.
- **Capped**: a line whose search stopped because it used the whole Search_Budget.
- **Linear_Checksum**: the optional `linearChecksum` member of a Dialect (assumption R3), which states the checksum as `total = (seed + Σ value(c) × weight(i)) mod modulus` and maps a total to a code.
- **Structural_Character**: a character whose substitution can change the weight of other characters under a Linear_Checksum (for `compute-c64-proofreader-2`: the space and `"`).
- **Repair_Candidate**: a `Candidate` from `@revenant/core` (`lineNo`, `text`, `code`, `edits`, `lintOk`) extended with its changes, likelihood, origin, `orderOk` and `demoted` flags.
- **Line_Repair**: the result for one Raw_Line: its Reading, status, ranked Repair_Candidates, chosen candidate, Resolution, Confidence_Note and search statistics.
- **Page_Repair**: the result for a page: the Dialect id, the resolved options, the Line_Repairs in input order and the ordering state.
- **Resolution**: how a Line_Repair's chosen candidate was set: `auto`, `chosen` (picked by a person), `edited` (typed by a person), `excluded` (marked by a person as not a listing line) or `none`.
- **Pinned_Line**: a Line_Repair whose Resolution is `chosen` or `edited`.
- **Live_Candidate**: a Repair_Candidate that is not demoted and whose `orderOk` is true.
- **Page_Pass**: the step that sets `orderOk` on every Repair_Candidate from the line numbers of all lines (Requirement 9).
- **Confidence_Note**: per-line data for the UI's confidence note: Survivor counts, the best Edit_Count, rejection counts, Evaluations, the Capped flag and the expected number of chance matches.
- **Boot_Failure**: `{ message: string; lineNo: number }`, a BASIC error with a line number read from emulator screen text.
- **DATA_Line**: a line whose chosen text, tokenized by the Dialect, contains the BASIC V2 `DATA` token byte.
- **Noise_Injector**: the seeded function that makes synthetic Raw_Lines from truth lines by applying confusion-map substitutions and formatting noise, labelled `synthetic`.
- **Truth_Lines**: the `lines` of `corpus/truth.json` (`lineNo`, `text`, `code`).
- **Perf_Project**: the Vitest project `perf` in `packages/repair/vitest.config.ts`, which runs `test/perf/**/*.test.ts` after every other test file, one file at a time.
- **Decisions_Log**: `docs/decisions.md`.
- **Evidence_Log**: `docs/kiro-log.md`.
- **Human_Todo**: `docs/HUMAN_TODO.md`.

## Requirements

### Requirement 1: Package and wiring

**User Story:** As a developer, I want the repair engine in its own workspace package, so that it is linted, type-checked and tested with the rest of the project and can run in the browser.

#### Acceptance Criteria

1. THE Repair_Engine SHALL exist at `packages/repair` with a `package.json` named `@revenant/repair`, private, `"type": "module"`, an `exports` entry `"."` pointing at `./src/index.ts`, `test` and `typecheck` scripts, `@revenant/core` as its only dependency, and `@revenant/dialects`, `vitest`, `fast-check`, `typescript` and `@types/node` as dev dependencies.
2. THE Repair_Engine SHALL provide a `tsconfig.json` extending `../../tsconfig.base.json` with `strict`, `allowImportingTsExtensions` and `erasableSyntaxOnly`, and SHALL write every relative import in `src/` with an explicit `.ts` extension.
3. THE Repair_Engine SHALL provide a Vitest configuration with a `unit` project and a Perf_Project, both running once without watch mode.
4. THE `src/` files of the Repair_Engine SHALL import no `node:` module and SHALL read no clock or random source, so that they run unchanged in a browser.
5. WHEN a developer runs `pnpm test`, `pnpm typecheck` or `pnpm lint` from the repository root, THE workspace SHALL include the Repair_Engine and exit 0 when every check passes, leaving `pnpm-workspace.yaml` unchanged.
6. WHEN this feature's tasks complete, THE `.kiro/steering/structure.md` file SHALL list `packages/repair` as `(exists)` with a one-line description.

### Requirement 2: Public API

**User Story:** As the developer of the `ocr-adapters` spec, I want a fixed, documented API, so that I can build against it before the UI exists.

#### Acceptance Criteria

1. THE Repair_Engine SHALL export `repairPage(lines: readonly RawLine[], dialect: DialectPlugin, options?: RepairOptions): PageRepair` and `repairLine(raw: RawLine, dialect: DialectPlugin, options?: RepairOptions): LineRepair` from `@revenant/repair`.
2. THE Repair_Engine SHALL export the type `RawLine` as exactly `{ text: string; confidence?: readonly number[] }`.
3. THE Repair_Engine SHALL export `RepairOptions` with the optional fields `maxEdits` (default 4), `maxCandidates` (default 50,000) and `confidenceThreshold` (default: none).
4. THE Repair_Engine SHALL export `chooseCandidate`, `editLine`, `excludeLine`, `exportable`, `parseBootFailure`, `reopenFromBootFailure`, `splitRawLine`, `formatRawLine` and `injectNoise`, the constants `DEFAULT_MAX_EDITS`, `DEFAULT_MAX_CANDIDATES` and `MAX_EDITS_LIMIT`, the error classes `RepairInputError`, `RepairOptionsError` and `RepairSelectionError`, and the result types named in the design.
5. THE Repair_Engine SHALL return new values from every exported function and SHALL leave its arguments unmodified.
6. THE Page_Repair and Line_Repair values SHALL be plain data that survive `structuredClone` unchanged and hold no function.
7. THE `repairPage` result SHALL hold one Line_Repair per input Raw_Line, in input order.

### Requirement 3: Input validation

**User Story:** As the developer of an OCR adapter, I want malformed input rejected with a precise error, so that adapter bugs surface at once.

#### Acceptance Criteria

1. IF a Raw_Line's `confidence` is present and its length differs from the length of `text`, THEN THE Repair_Engine SHALL throw a `RepairInputError` of kind `confidence-length` carrying the line index.
2. IF a Raw_Line's `confidence` contains a value that is not a finite number from 0 to 1, THEN THE Repair_Engine SHALL throw a `RepairInputError` of kind `confidence-range` carrying the line index and the character index.
3. IF `maxEdits` is not an integer from 0 to `MAX_EDITS_LIMIT` (8), THEN THE Repair_Engine SHALL throw a `RepairOptionsError` of kind `max-edits`.
4. IF `maxCandidates` is not an integer from 1 to 10,000,000, THEN THE Repair_Engine SHALL throw a `RepairOptionsError` of kind `max-candidates`.
5. IF `confidenceThreshold` is present and is not a finite number from 0 to 1, THEN THE Repair_Engine SHALL throw a `RepairOptionsError` of kind `confidence-threshold`.

### Requirement 4: Tolerant splitting and normalisation

**User Story:** As a user with a photographed page, I want each OCR line split into line number, text and code even when OCR misread a digit or a code letter, so that the checksum can still be applied.

#### Acceptance Criteria

1. WHEN `splitRawLine` receives a Raw_Line, THE Repair_Engine SHALL build the Normalised_Text and split it into the Line_Number_Token, the Text_Field and the Code_Token, recording each character's raw index.
2. THE Repair_Engine SHALL keep the spaces inside the Text_Field exactly as read, so that spaces outside quotation marks (which do not affect the checksum) and spaces inside quotation marks (which do) both reach the checksum unchanged.
3. THE Repair_Engine SHALL treat each Line_Number_Token character as a position with the ASCII digits as its Allowed_Set, so that, for example, `l0`, `IO` and `S0` read as line numbers through the Confusion_Sets.
4. THE Repair_Engine SHALL treat each Code_Token character as a position with the Code_Alphabet as its Allowed_Set, so that, for example, a code read as `8F` yields the code `BF`.
5. IF the Normalised_Text has fewer than two runs of non-space characters, the Code_Token length differs from the Code_Length, or a Line_Number_Token or Code_Token position has neither its own character in its Allowed_Set nor any Alternative, THEN THE Repair_Engine SHALL return a Line_Repair with no Reading, status `UNRESOLVED` and reason `split`.
6. IF a Text_Field position is a Forced_Position with no Alternative, THEN THE Repair_Engine SHALL return a Line_Repair with status `UNRESOLVED` and reason `charset` naming the raw index.
7. THE Repair_Engine SHALL provide `formatRawLine({ lineNo, text, code })` returning `<lineNo> <text> <code>`, or `<lineNo> <code>` when `text` is empty.
8. FOR ALL lines with a line number from 0 to 63999, an MVP_Charset text with no leading or trailing space and a code of Code_Length Code_Alphabet letters, splitting `formatRawLine` of the line, with extra spaces or tabs added between tokens and at both ends and any letters lowercased, SHALL return a Reading equal to the line (round trip).
9. THE design SHALL state the errors the Repair_Engine does not repair: dropped or inserted non-space characters, dropped or inserted spaces inside quotation marks, transposed characters, multi-character confusions such as `rn` for `m`, merged or split tokens (for example a line number joined to the text or a code split by a space), merged or split lines, and characters whose confusion is not in the Confusion_Sets.

### Requirement 5: Uncertain positions and alternatives

**User Story:** As a maintainer, I want the search space defined only by the static confusion map, so that repairs are explainable and tuning is a data change.

#### Acceptance Criteria

1. THE Repair_Engine SHALL take every Alternative from the Dialect's Confusion_Sets and from no other source.
2. THE Repair_Engine SHALL restrict Code_Token Alternatives to the Code_Alphabet and Line_Number_Token Alternatives to the ASCII digits.
3. THE Repair_Engine SHALL treat every position with at least one Alternative, and every Forced_Position, as an Uncertain_Position.
4. WHERE `confidenceThreshold` is set and the Raw_Line has `confidence`, THE Repair_Engine SHALL treat a position that is not a Forced_Position and whose confidence is at or above the threshold as certain.
5. THE Repair_Engine SHALL order Uncertain_Positions by raw index and each position's Alternatives by UTF-16 code unit, so that the search does not depend on the order of keys or members in the Confusion_Sets.

### Requirement 6: Candidate search

**User Story:** As a user, I want the fewest substitutions that make each line check, so that the repair most likely to be right is found first.

#### Acceptance Criteria

1. WHEN `repairLine` searches a Reading, THE Repair_Engine SHALL evaluate Assignments level by level, Edit_Count 0, 1, 2 and so on up to `maxEdits`, completing each Level before starting the next.
2. WHEN the search completes the Best_Level `K`, THE Repair_Engine SHALL also complete Level `K + 1` if `K + 1` is at most `maxEdits`, and SHALL then stop.
3. THE Repair_Engine SHALL keep as Repair_Candidates exactly the Survivors whose Edit_Count is at most the Complete_Level.
4. THE Repair_Engine SHALL set each search Repair_Candidate's `edits` to its Edit_Count and `lintOk` to true, and SHALL record each change as the raw index, the character read and the character chosen.
5. WHEN the number of Evaluations for a line reaches the Search_Budget before the search stops, THE Repair_Engine SHALL stop the search, mark the line Capped, and keep only Survivors at or below the Complete_Level.
6. THE Repair_Engine SHALL record per line the number of Evaluations, the Complete_Level, the Best_Level (or none) and the Capped flag.
7. IF the search ends with no Survivor, THEN THE Repair_Engine SHALL set status `UNRESOLVED` with reason `capped` when the line is Capped and `no-match` otherwise.
8. THE search SHALL be deterministic: equal Raw_Lines, Dialects and options SHALL give deep-equal Line_Repairs.

### Requirement 7: Ranking and confidence note

**User Story:** As a user resolving an ambiguous line, I want candidates in a sensible order with an honest note, so that I can judge how far to trust a match.

#### Acceptance Criteria

1. THE Repair_Engine SHALL rank Repair_Candidates by `edits` ascending, then by likelihood descending, then by line number, text and code in ascending UTF-16 code-unit order.
2. THE Repair_Engine SHALL compute a candidate's likelihood as the sum, over its changed positions, of one minus the position's confidence, using 0.5 for a position without confidence.
3. THE Repair_Engine SHALL give each Line_Repair a Confidence_Note holding the number of Live_Candidates, the number at the lowest live Edit_Count, that Edit_Count, the number of checksum matches rejected by `lintOk`, the number of candidates rejected by the Page_Pass, the Evaluations, the Capped flag, and the expected chance matches, computed as Evaluations divided by Code_Space.
4. THE Repair_Engine SHALL expose Code_Space in the Confidence_Note, so that the UI can state that one wrong reading in about 256 matches a code by chance.

### Requirement 8: Incremental checksum

**User Story:** As a user, I want a full page repaired in a few seconds, so that the demo flows without waiting.

#### Acceptance Criteria

1. THE `@revenant/core` `DialectPlugin` type SHALL gain an optional `linearChecksum` member of the exported type `LinearChecksum`, with `modulus`, `structural` (a string of Structural_Characters), `analyse(lineNo, text)` returning the total and one weight per UTF-16 code unit of `text`, and `codeOf(total)`.
2. THE `compute-c64-proofreader-2` Dialect SHALL provide a Linear_Checksum with modulus 65536, Structural_Characters space and `"`, each weight equal to the character's 1-based counted position (0 for a skipped space), and `codeOf` applying the XOR fold and letters of `docs/algorithm.md`, without changing `checksum.ts`.
3. FOR ALL line numbers from 0 to 63999 and MVP_Charset texts, `codeOf(analyse(lineNo, text).total)` SHALL equal `checksum(lineNo, text)`.
4. WHEN an Assignment substitutes only characters that are not Structural_Characters in the Text_Field, THE Repair_Engine SHALL compute the total as the base total plus, for each change, the new value minus the old value times the position's weight, modulo the modulus.
5. WHEN an Assignment substitutes a Structural_Character or puts one in place, THE Repair_Engine SHALL compute the total with a full `analyse` of the candidate text.
6. WHERE the Dialect has no Linear_Checksum, THE Repair_Engine SHALL compute every Evaluation with `dialect.checksum` and SHALL return Line_Repairs deep-equal to those of the incremental path for a Dialect that has one.
7. THE `docs/algorithm.md` file SHALL describe the incremental form in the project's own words.

### Requirement 9: Page pass and line status

**User Story:** As a user, I want line numbers to be checked across the page, so that a repair that breaks the line order is not trusted.

#### Acceptance Criteria

1. WHEN `repairPage` has repaired every line, THE Repair_Engine SHALL run the Page_Pass, in which a line's option set is its chosen candidate for a Pinned_Line, its non-demoted candidates otherwise, and no set for an excluded line.
2. THE Page_Pass SHALL set `orderOk` true on a non-demoted candidate exactly when some choice of one option from every other non-empty option set, together with that candidate, gives line numbers that strictly increase in page order.
3. IF no choice from the non-empty option sets gives strictly increasing line numbers, THEN THE Page_Pass SHALL set the page's ordering to `conflict` with the index of the first line where the sequence cannot continue, and SHALL set `orderOk` true on every non-demoted candidate.
4. THE Repair_Engine SHALL set the status of a Pinned_Line to `VERIFIED`.
5. WHILE a line has been reopened by a Boot_Failure and is not a Pinned_Line, THE Repair_Engine SHALL set its status to `AMBIGUOUS` when the line has a Live_Candidate and `UNRESOLVED` otherwise, and SHALL leave it without a chosen candidate.
6. THE Repair_Engine SHALL set the status of every other line to `VERIFIED`, with Resolution `auto` and the candidate as `chosen`, when exactly one Live_Candidate has the lowest Edit_Count among the Live_Candidates; to `AMBIGUOUS` when two or more do; and to `UNRESOLVED` when the line has no Live_Candidate.
7. IF a line has Survivors but no Live_Candidate after the Page_Pass, THEN THE Repair_Engine SHALL give it reason `ordered-out`.

### Requirement 10: Selection, manual edit and export

**User Story:** As a user, I want to pick a candidate, type a correction or drop a stray line, so that every line can be resolved and the program exported.

#### Acceptance Criteria

1. WHEN `chooseCandidate(page, lineIndex, candidateIndex)` is called, THE Repair_Engine SHALL return a Page_Repair in which that candidate is the line's chosen candidate, not demoted, with Resolution `chosen`, the reopened flag cleared, and the Page_Pass and every status recomputed.
2. IF `lineIndex` or `candidateIndex` is out of range, THEN THE Repair_Engine SHALL throw a `RepairSelectionError` of kind `line-index` or `candidate-index`.
3. WHEN `editLine(page, lineIndex, edit, dialect)` is called with `edit = { lineNo, text, code? }`, THE Repair_Engine SHALL accept the edit exactly when the line number is an integer from 0 to 63999, the text does not start with a digit, `dialect.checksum` accepts the input, and the checksum equals `edit.code` when given or, otherwise, one of the codes the Reading's Code_Token can stand for.
4. WHEN `editLine` accepts an edit, THE Repair_Engine SHALL add a Repair_Candidate of origin `manual` with `lintOk` set from `lintOk(text)` and `edits` set to the Levenshtein distance defined in the design, make it the chosen candidate with Resolution `edited`, and recompute the Page_Pass and every status.
5. IF `editLine` rejects an edit, THEN THE Repair_Engine SHALL return the page unchanged together with the outcome `invalid-line-number`, `leading-digit`, `dialect-rejected`, `code-required` (no `code` given and no Reading) or `checksum-mismatch`.
6. WHEN `excludeLine(page, lineIndex)` is called, THE Repair_Engine SHALL set the line's Resolution to `excluded`, clear its chosen candidate and recompute the Page_Pass; a later `chooseCandidate` or accepted `editLine` on that line SHALL include it again.
7. THE `exportable(page)` function SHALL return true exactly when the page has at least one line that is not excluded, every line that is not excluded has status `VERIFIED` and a chosen candidate, and the page's ordering is not `conflict`.

### Requirement 11: Boot-failure reopen

**User Story:** As a user whose recovered program stops with a BASIC error, I want the line it names reopened, so that a wrong repair that passed the checksum can be corrected.

#### Acceptance Criteria

1. WHEN `parseBootFailure(screen)` receives emulator screen text containing `?<NAME> ERROR IN <lineNo>` (with one or more spaces before `ERROR`), THE Repair_Engine SHALL return the last such match as `{ message, lineNo }`, with the name's internal spaces collapsed to one (for example `SYNTAX`, `OUT OF DATA`, `UNDEF'D STATEMENT`).
2. IF the screen text contains no error with a line number, THEN `parseBootFailure` SHALL return `null`.
3. WHEN `reopenFromBootFailure(page, failure, dialect)` is called, THE Repair_Engine SHALL target the line that is not excluded and whose chosen candidate's line number equals `failure.lineNo`.
4. WHEN the targeted line is a DATA_Line, THE Repair_Engine SHALL also target the lines directly before and after it that are DATA_Lines.
5. WHEN `failure.message` is `OUT OF DATA`, THE Repair_Engine SHALL also target every DATA_Line whose chosen candidate has `edits` above 0.
6. WHEN a line is targeted, THE Repair_Engine SHALL mark its chosen candidate demoted, clear the chosen candidate, set Resolution `none` and the reopened flag, and recompute the Page_Pass and every status.
7. THE `reopenFromBootFailure` function SHALL return the new Page_Repair and the sorted indices of the targeted lines.
8. IF no line that is not excluded has a chosen candidate with `failure.lineNo`, THEN THE Repair_Engine SHALL return the page deep-equal to the input and an empty index list.

### Requirement 12: Synthetic noise and integration test

**User Story:** As the project owner, I want a repeatable synthetic recovery test on our own corpus, so that the repair loop is exercised end to end before real photos exist.

#### Acceptance Criteria

1. THE Repair_Engine SHALL provide `injectNoise(truth, seed, profile?)` that returns, for each truth line, a Raw_Line formatted as the Typesetter row (the typed line padded to 79 characters, 6 spaces, the code), the truth line and the list of injected changes, with the whole result labelled `synthetic`.
2. THE Noise_Injector SHALL replace characters only with members of their Confusion_Sets entry, apply at most the profile's per-line substitution limit (default 3), and add formatting noise (extra spaces between tokens, lowercase letters) at the profile's rates.
3. WHERE the profile enables synthetic confidence, THE Noise_Injector SHALL give substituted characters lower confidence values than unchanged characters, drawn from fixed ranges stated in the design.
4. FOR ALL seeds, `injectNoise` with the same truth, seed and profile SHALL return deep-equal results, using its own seeded generator.
5. THE integration test SHALL run the Noise_Injector over the Truth_Lines for 20 fixed seeds, with and without synthetic confidence, run `repairPage` on each page, and print the counts of lines `VERIFIED` with the truth, `VERIFIED` with another text, `AMBIGUOUS` with the truth among the candidates, `AMBIGUOUS` without it, and `UNRESOLVED`, labelled as synthetic and not a G1 result.
6. THE integration test SHALL assert that the five counts add up to the number of lines and that every candidate meets the Survivor conditions, and SHALL assert no recovery rate.
7. WHEN the integration test has been run, THE Decisions_Log SHALL record the printed counts, the seeds, the profile and the command.

### Requirement 13: Performance

**User Story:** As a user, I want the full corpus page repaired in a few seconds, so that the demo flow stays interactive.

#### Acceptance Criteria

1. WHEN `repairPage` runs with default options on the 32 Truth_Lines with Noise_Injector noise from a fixed seed and the default profile, THE Repair_Engine SHALL return within 3,000 ms on the development machine.
2. THE timing assertion SHALL live only in the Perf_Project, at `packages/repair/test/perf/page.perf.test.ts`.
3. WHEN the perf test has been run, THE Decisions_Log SHALL record the measured time, the seed and the command.

### Requirement 14: Correctness properties as tests

**User Story:** As a developer, I want the repair guarantees checked over many generated inputs, so that soundness and minimality hold beyond hand-picked examples.

#### Acceptance Criteria

1. FOR ALL Raw_Lines and option values, every Repair_Candidate of origin `search` SHALL meet the Survivor conditions and have `edits` equal to its number of changes, and every `VERIFIED` line with Resolution `auto` SHALL have exactly one Live_Candidate at its lowest live Edit_Count (soundness).
2. FOR ALL short Raw_Lines, the search Repair_Candidates SHALL equal the Survivors found by a brute-force enumeration of all Assignments up to the Complete_Level using `dialect.checksum`, no Survivor SHALL exist below the Best_Level, and the result SHALL be the same with and without the Linear_Checksum (minimal repair).
3. FOR ALL lines formatted with `formatRawLine` whose code is the checksum and whose text passes `lintOk` and does not start with a digit, `repairLine` SHALL return `VERIFIED` with a chosen candidate of 0 edits equal to the line (identity).
4. FOR ALL such lines with `e` confusion-map substitutions at distinct positions, `e` at most `maxEdits`, and an uncapped search, the truth SHALL be among the Repair_Candidates or a Repair_Candidate SHALL have at most `e − 2` edits (recovery).
5. FOR ALL pages, `repairPage` SHALL return deep-equal results when called twice and when the Confusion_Sets keys and members are given in a different order (determinism).
6. FOR ALL Raw_Lines and Search_Budgets, the Evaluations SHALL not exceed the Search_Budget, and a Capped line SHALL have a Complete_Level below the Level at which the search would otherwise have stopped (cap honoured).
7. FOR ALL small pages of option sets, `orderOk` SHALL equal the result of a brute-force search over strictly increasing choices, and the ordering SHALL be `conflict` exactly when no such choice exists (page ordering filter).
8. FOR ALL pages with chosen candidates and Boot_Failures, the targeted lines SHALL lose their chosen candidate, their previous chosen candidate SHALL be demoted and not chosen again, their status SHALL not be `VERIFIED`, and lines outside the targets that are Pinned_Lines or excluded SHALL keep their Resolution and chosen candidate (reopen correctness).
9. Each property test SHALL use `fast-check` with at least 100 runs, start with `// Feature: repair-loop, Property N: <statement>` followed by a `**Validates: Requirements X.Y**` line, and live in its own `packages/repair/test/properties/pNN-*.test.ts` file.
10. THE test files SHALL each contain fewer than 10 listing-shaped lines and SHALL read larger inputs from `corpus/truth.json` or generate them in memory, so that `pnpm guard:listings` stays clean.

### Requirement 15: Confusion-map tuning

**User Story:** As a maintainer, I want confusion-map changes to stay data-only and recorded, so that tuning never touches the checksum or the search code.

#### Acceptance Criteria

1. THE feature SHALL add the pairs `O`↔`D` and `O`↔`Q` to `packages/dialects/compute-c64-proofreader-2/confusion-sets.ts` in both directions, keeping the map symmetric and frozen, and SHALL change no other dialect file for tuning.
2. WHEN a pair is added to the Confusion_Sets, THE Decisions_Log SHALL record the pair, the reason and the effect on the existing confusion-set tests.
3. THE Repair_Engine SHALL read the Confusion_Sets only through the Dialect, so that a tuning change needs no Repair_Engine change.

### Requirement 16: Legal, records and delivery

**User Story:** As the project owner, I want truthful records and a clean delivery, so that the hackathon evidence is real.

#### Acceptance Criteria

1. THE Repair_Engine, its tests and its docs SHALL contain no magazine listing text, scan or Proofreader material, and SHALL use only the project's own `corpus/` files and generated text.
2. THE feature SHALL record in the Decisions_Log, with date, decision, reason and evidence: the package placement, the Linear_Checksum hook, the search and status rules with their defaults, the confusion pairs added, the synthetic integration counts and the perf time.
3. THE feature SHALL append an Evidence_Log entry using the template heading `## <date> — <phase/task>` and the bullets Kiro feature used, What I asked / configured, What Kiro produced, What went wrong or surprised me, and Evidence, written from real results only.
4. THE feature SHALL make checkpoint commits at documented points, staging only named paths.
5. WHEN the last commit is made, THE feature SHALL attempt `git push origin HEAD` once, never with force.
6. IF the push is blocked or does not finish, THEN THE feature SHALL add the unpushed commit hashes to the push list in the Human_Todo without retrying.

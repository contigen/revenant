# Requirements Document

## Introduction

The `basic-core` feature provides the foundational Commodore BASIC V2 language layer for project Revenant, living in the `packages/core` workspace package. It supplies the shared domain types used across the project and the pure, deterministic language operations that later specs depend on: a tokenizer (crunch) that reproduces the Commodore 64 ROM's behaviour, a detokenizer (list) that converts token bytes back to text, a PRG assembler and parser for the on-disk program format, and a heuristic linter used later to filter OCR repair candidates.

This spec deliberately excludes the OCR pipeline, the checksum repair search, dialect plugins beyond the shared type definition, and the emulator. It targets an MVP input of uppercase plain printable ASCII BASIC with no PETSCII control or graphics characters, while leaving a clean extension point for a later `{CLR}`-style notation. Correctness is validated primarily through property-based testing with `fast-check`, plus a differential parity test against VICE's `petcat` tool that skips cleanly when `petcat` is not installed.

The feature reproduces observed C64 ROM behaviour, including quirks (for example keyword matching inside variable names such as `FORT=` crunching to `FOR T`), rather than any "intended" or idealised BASIC semantics.

## Glossary

- **Core_Package**: The `packages/core` workspace package (scope `@revenant/core`) that exports the shared types and language operations defined by this feature.
- **BASIC_V2**: Commodore BASIC version 2.0 as implemented in the Commodore 64 ROM.
- **Token_Table**: The BASIC V2 keyword-to-byte mapping covering token bytes `$80` through `$CB` (76 entries). The pi symbol (byte `$FF`) is not a Token_Table entry; its text form is the separately exported Pi_Text constant, which the Detokenizer emits for `$FF`.
- **Tokenizer**: The component that converts a line of BASIC source text into the tokenized byte sequence (the ROM "crunch" operation), excluding the line-number and link-pointer framing.
- **Detokenizer**: The component that converts a tokenized byte sequence back into BASIC source text (the ROM "list" operation).
- **PRG_Assembler**: The component that assembles an ordered collection of tokenized lines into a complete PRG byte image.
- **PRG_Parser**: The component that parses a PRG byte image back into an ordered collection of lines.
- **Linter**: The component exposing the `lint(text)` operation that heuristically detects likely defects in a line of BASIC source text.
- **Listing_Parser**: The component implementing `parseListingLine`, which splits a raw listing line into its line number, source text, and checksum code; it is generic over a code alphabet and code length so that dialects can reuse it.
- **Petcat_Parity_Test**: The differential test that compares Tokenizer output against the output of VICE's `petcat -w2` for generated BASIC lines.
- **PRG_Image**: A byte sequence beginning with a 2-byte little-endian load address followed by linked tokenized lines and a null link terminator.
- **Load_Address**: The 16-bit little-endian load address `$0801` that prefixes a PRG_Image and establishes the base for link pointers.
- **Link_Pointer**: The 2-byte little-endian absolute address stored at the start of each line that points to the start of the next line, or `$0000` to mark the end of the program.
- **Line_Record**: A single program line within a PRG_Image, consisting of a Link_Pointer, a 2-byte little-endian line number, the tokenized body, and a single zero terminator byte.
- **Quoted_Text**: A run of characters that begins at a double-quote character and continues until the next double-quote character or end of line.
- **DATA_Tail**: The characters following a `DATA` keyword up to the next colon that is outside Quoted_Text, or to end of line.
- **REM_Tail**: The characters following a `REM` keyword to end of line.
- **Lint_Issue**: A structured record describing one detected defect, including a severity, a category code, a human-readable message, and a character offset.
- **Lint_Severity**: The severity of a Lint_Issue, exactly `error` or `warning`; only `error` issues make a line fail lint.
- **ListingLine**: The shared type describing a parsed listing line (line number, source text, checksum code, optional per-character confidence).
- **DialectPlugin**: The shared interface describing a per-publication dialect, including its checksum function, tokenizer, and confusion sets.
- **MVP_Charset**: The set of input characters supported in this feature's MVP: uppercase plain printable ASCII, excluding PETSCII control and graphics characters.
- **Placeholder_Notation**: The text rendering `{$XX}` of a non-keyword byte in the range `$80`–`$FE`, where `XX` is the byte value as two-digit uppercase hexadecimal (for example `{$CC}`).
- **Pi_Text**: The string `π` (U+03C0), the text form of token byte `$FF`, exported by Core_Package.

## Requirements

### Requirement 1: Shared domain types

**User Story:** As a developer of later Revenant specs, I want the shared domain types defined in Core_Package, so that the OCR, repair, dialect, and emulator specs can import a single consistent type layer.

#### Acceptance Criteria

1. THE Core_Package SHALL export, from its package root entry point `@revenant/core`, a `ListingLine` type with exactly these fields: required `lineNo` (number, the BASIC line number 0–63999), required `text` (string, the statement text without line number or checksum code), required `code` (string, the printed checksum code), and optional `confidence` (array of numbers, one per character of `text`, each 0.0–1.0).
2. THE Core_Package SHALL export a `Candidate` type with exactly these required fields: `lineNo` (number), `text` (string), `code` (string), `edits` (number, the non-negative integer count of character edits from the source `ListingLine` to the candidate), and `lintOk` (boolean, true when the candidate text produced zero lint errors).
3. THE Core_Package SHALL export a `LineStatus` type defined as a union of exactly the string literals `VERIFIED`, `AMBIGUOUS`, and `UNRESOLVED`, such that the TypeScript compiler reports a type error when any other string is assigned.
4. THE Core_Package SHALL export a `LineResult` type with exactly these fields: required `source` (ListingLine), required `status` (LineStatus), required `candidates` (array of Candidate, possibly empty), and optional `chosen` (Candidate, an element of `candidates` selected as the resolved line).
5. THE Core_Package SHALL export a `DialectPlugin` interface with exactly these required members: `id` (string), `codeAlphabet` (string of permitted code characters), `confusionSets` (record of string to array of strings OCR may confuse with the key), `parseListingLine` (string → ListingLine or null), `checksum` (line number, text → string code), `tokenize` (string → `Uint8Array`), and `emulatorProfile` (the string literal type `c64`).
6. WHEN a TypeScript source file imports `ListingLine`, `Candidate`, `LineStatus`, `LineResult`, and `DialectPlugin` from `@revenant/core` and is compiled in strict mode, THE TypeScript compiler SHALL complete with zero errors.
7. IF a value typed as `ListingLine`, `Candidate`, `LineResult`, or `DialectPlugin` omits a required field or assigns a wrongly typed value to a field defined in criteria 1 to 5, THEN THE TypeScript compiler SHALL report at least one type error under strict mode.

### Requirement 2: BASIC V2 token table

**User Story:** As a developer, I want the complete BASIC V2 token table defined once, so that the Tokenizer and Detokenizer share a single authoritative keyword mapping.

#### Acceptance Criteria

1. THE Core_Package SHALL define a Token_Table containing exactly 76 BASIC_V2 keyword entries, one for each byte `$80`–`$CB`, each byte mapping to exactly one uppercase keyword with no spelling repeated: `$80 END`, `$81 FOR`, `$82 NEXT`, `$83 DATA`, `$84 INPUT#`, `$85 INPUT`, `$86 DIM`, `$87 READ`, `$88 LET`, `$89 GOTO`, `$8A RUN`, `$8B IF`, `$8C RESTORE`, `$8D GOSUB`, `$8E RETURN`, `$8F REM`, `$90 STOP`, `$91 ON`, `$92 WAIT`, `$93 LOAD`, `$94 SAVE`, `$95 VERIFY`, `$96 DEF`, `$97 POKE`, `$98 PRINT#`, `$99 PRINT`, `$9A CONT`, `$9B LIST`, `$9C CLR`, `$9D CMD`, `$9E SYS`, `$9F OPEN`, `$A0 CLOSE`, `$A1 GET`, `$A2 NEW`, `$A3 TAB(`, `$A4 TO`, `$A5 FN`, `$A6 SPC(`, `$A7 THEN`, `$A8 NOT`, `$A9 STEP`, `$AA +`, `$AB -`, `$AC *`, `$AD /`, `$AE ^`, `$AF AND`, `$B0 OR`, `$B1 >`, `$B2 =`, `$B3 <`, `$B4 SGN`, `$B5 INT`, `$B6 ABS`, `$B7 USR`, `$B8 FRE`, `$B9 POS`, `$BA SQR`, `$BB RND`, `$BC LOG`, `$BD EXP`, `$BE COS`, `$BF SIN`, `$C0 TAN`, `$C1 ATN`, `$C2 PEEK`, `$C3 LEN`, `$C4 STR$`, `$C5 VAL`, `$C6 ASC`, `$C7 CHR$`, `$C8 LEFT$`, `$C9 RIGHT$`, `$CA MID$`, `$CB GO`.
2. THE Core_Package SHALL export Pi_Text (`π`, U+03C0) as a constant separate from the Token_Table, and the Detokenizer SHALL emit Pi_Text for byte `$FF` under Requirement 4.2. Byte `$FF` is not a Token_Table entry, so the Token_Table remains the 76 keyword entries `$80`–`$CB` of criterion 1. Because `π` is outside MVP_Charset, the MVP Tokenizer rejects it under Requirement 5.3.
3. THE Token_Table SHALL list its 76 keyword entries in ascending token-byte order, so that the Tokenizer, testing keywords in that order and selecting the first whose full spelling matches, makes the same choice as the C64 ROM crunch routine (for example, `INPUT#1` yields `$84` then `1`, `INPUT A` yields `$85`, and `GOTO10` yields `$89` rather than `$CB`).
4. IF the Detokenizer encounters a byte in the range `$CC`–`$FE` outside quoted text, THEN THE Detokenizer SHALL emit the Placeholder_Notation `{$XX}` for that byte (for example `{$CC}`), without signalling an error and without changing how later bytes are rendered.
5. THE Core_Package SHALL export the Token_Table as the only keyword-to-byte mapping used by both the Tokenizer and the Detokenizer, such that each of the 76 keyword spellings on its own tokenizes to its single byte and that byte detokenizes back to the identical spelling.

### Requirement 3: Tokenizer crunch behaviour

**User Story:** As a developer, I want a tokenizer that reproduces the C64 ROM crunch behaviour, so that recovered listings tokenize to the exact bytes the original hardware would produce.

#### Acceptance Criteria

1. WHEN the Tokenizer reaches a source position outside Quoted_Text, a DATA_Tail, and a REM_Tail, THE Tokenizer SHALL compare the text at that position against the Token_Table keywords in ascending token-byte order, replace the first keyword whose characters all match with its token byte, and resume after the matched keyword (for example, `INPUT#` produces `$84`, not `$85 $23`, and `GOTO` produces `$89`, not `$CB $A4`).
2. WHILE the Tokenizer is inside Quoted_Text, THE Tokenizer SHALL copy each character, including the opening and closing `"` (`$22`), verbatim as its ASCII byte without keyword matching; where no closing quote exists, Quoted_Text extends to end of line (for example, `"FOR"` produces `$22 $46 $4F $52 $22`).
3. WHEN the Tokenizer matches `DATA`, THE Tokenizer SHALL emit `$83`, copy the DATA_Tail verbatim as ASCII bytes, emit the terminating colon outside Quoted_Text as `$3A`, and resume keyword matching after that colon (for example, `DATA PRINT:PRINT` produces `$83 $20 $50 $52 $49 $4E $54 $3A $99`).
4. WHEN the Tokenizer matches `REM`, THE Tokenizer SHALL emit `$8F` and copy every remaining character, including quotes and colons, verbatim to end of line (for example, `REM "A":PRINT` produces `$8F $20 $22 $41 $22 $3A $50 $52 $49 $4E $54`).
5. WHEN a matched keyword is followed by further letters of a longer identifier, THE Tokenizer SHALL still replace the keyword and process the remaining characters under criteria 1 and 7 (for example, `FORT=` produces `$81 $54 $B2`).
6. THE Tokenizer SHALL emit every space outside Quoted_Text, DATA_Tail and REM_Tail as `$20` without removing or collapsing spaces, and SHALL NOT match a keyword across a space (for example, `GO TO` produces `$CB $20 $A4`). Spaces between the line number and the start of the text are part of the line framing, not the text: the C64 ROM line-entry routine discards them before crunching (typing `10  PRINT` stores body `$99`), and in Core_Package the Listing_Parser removes them (Requirement 9.1), so the Tokenizer is specified over the text after framing; the Tokenizer still copies any spaces it is given verbatim (for example, `  PRINT` produces `$20 $20 $99`).
7. IF no keyword matches at a position outside Quoted_Text, DATA_Tail and REM_Tail, THEN THE Tokenizer SHALL emit that character as its ASCII byte and try again at the next position; the operators `+ - * / ^ > = <` are keywords (`$AA`–`$AE`, `$B1`–`$B3`) handled by criterion 1 (for example, `A=B+1` produces `$41 $B2 $42 $AA $31`).
8. WHEN the Tokenizer encounters `?` outside Quoted_Text, DATA_Tail and REM_Tail, THE Tokenizer SHALL emit the PRINT token `$99` in its place; a `?` inside Quoted_Text, a DATA_Tail or a REM_Tail SHALL be copied as `$3F`.

### Requirement 4: Detokenizer

**User Story:** As a developer, I want a detokenizer that converts token bytes back to text, so that I can display recovered programs and support round-trip verification.

#### Acceptance Criteria

1. WHILE the Detokenizer is outside quoted text, WHEN it encounters a byte `$80`–`$CB`, THE Detokenizer SHALL emit exactly that byte's Token_Table keyword text (for example, `$99` → `PRINT`, `$A4` → `TO`).
2. WHEN the Detokenizer encounters `$FF`, THE Detokenizer SHALL emit Pi_Text, inside or outside quoted text.
3. WHEN the Detokenizer encounters a byte `$01`–`$7F`, THE Detokenizer SHALL emit the single character with that code (for example, `$41` → `A`, `$20` → space, `$22` → `"`), inside or outside quoted text.
4. WHEN the Detokenizer converts a body of 0 to 255 bytes, THE Detokenizer SHALL return the per-byte texts concatenated in byte order with nothing inserted or removed, and an empty string for an empty body.
5. THE Detokenizer SHALL start each body outside quoted text, toggle quoted state on each `$22` byte, and stay inside quoted text to the end of the body when the body has an odd number of `$22` bytes.
6. IF the Detokenizer encounters a byte `$80`–`$FE` inside quoted text, or a byte `$CC`–`$FE` outside quoted text, THEN THE Detokenizer SHALL emit the Placeholder_Notation `{$XX}` for it without expanding it to a keyword, SHALL NOT raise an error, and SHALL continue with the next byte.
7. IF the body contains a `$00` byte, THEN THE Detokenizer SHALL stop at the first `$00` and return only the text for the bytes before it.

### Requirement 5: Abbreviation and character-set handling

**User Story:** As a developer, I want the MVP input constraints and abbreviation handling defined explicitly, so that the supported input is unambiguous and a later PETSCII extension is clean.

#### Acceptance Criteria

1. THE Tokenizer SHALL define MVP_Charset as exactly the 64 ASCII characters with code points `$20` through `$5F` inclusive: space, `!` through `/`, digits `0` through `9`, `:` through `@`, uppercase letters `A` through `Z`, `[`, backslash, `]`, caret, and the underscore character (code point `$5F`), each treated as the byte equal to its code point.
2. WHEN every character of the input text is in MVP_Charset, THE Tokenizer SHALL accept it and produce token bytes without a character-set error.
3. IF the input text contains any character outside MVP_Charset, including lowercase `a`–`z`, `{`, `}`, `` ` ``, `|`, `~`, DEL, tab, any other control character `$00`–`$1F` (including CR and LF), or any code point above `$7F` (including `π`), THEN THE Tokenizer SHALL signal a documented character-set error giving the 0-based offset and code point of the first offending character, and SHALL produce no token bytes.
4. THE Tokenizer SHALL encode `?` as specified in Requirement 3.8, so that `?"HI"` and `PRINT"HI"` produce identical bytes, and `"?"`, `REM ?` and `DATA ?` keep `?` as `$3F`.
5. THE Tokenizer SHALL recognise every keyword other than PRINT only from its full spelling and SHALL perform no other abbreviation expansion.
6. WHERE a future PETSCII control-character notation (such as `{CLR}`) is added, THE Tokenizer SHALL provide a documented extension point for it, such that output for any input made only of MVP_Charset characters stays byte-identical to the MVP output. The brace notation `{...}` is reserved for that extension and for Placeholder_Notation.

### Requirement 6: PRG assembly

**User Story:** As a developer, I want to assemble tokenized lines into a PRG image, so that recovered programs can be stored and later loaded into the emulator.

#### Acceptance Criteria

1. THE PRG_Assembler SHALL write the Load_Address `$0801` as the first two bytes of every PRG_Image (`$01 $08`) and place the first Line_Record (or, for an empty program, the terminating `$0000` link) at address `$0801`, byte offset 2.
2. WHEN the PRG_Assembler emits a Line_Record, THE PRG_Assembler SHALL write a 2-byte little-endian Link_Pointer equal to the record's start address plus 5 plus its body length, which is the next record's start address, or for the last record the address of the terminating `$0000` link.
3. WHEN the PRG_Assembler emits a Line_Record, THE PRG_Assembler SHALL write the line number as 16-bit little-endian, then the body byte-for-byte with no truncation, padding or re-tokenization, then one `$00` terminator; this applies to empty bodies and to bodies longer than 88 bytes.
4. WHEN the PRG_Assembler has emitted the last Line_Record, THE PRG_Assembler SHALL write `$00 $00` as the final two bytes and nothing after, so the image length is 4 plus the sum over lines of (5 plus body length).
5. IF a line number is not an integer in 0–63999, THEN THE PRG_Assembler SHALL signal an error identifying the line number and its 0-based input index, and return no PRG_Image.
6. IF a line number is less than or equal to the previous line's number, THEN THE PRG_Assembler SHALL signal an error identifying the 0-based index and line number of the first offending line, and return no PRG_Image.
7. IF a body contains a `$00` byte, THEN THE PRG_Assembler SHALL signal an error identifying the 0-based line index and the offset of the first `$00` in that body, and return no PRG_Image.
8. WHEN the PRG_Assembler receives zero lines, THE PRG_Assembler SHALL return the 4-byte image `$01 $08 $00 $00` without error.
9. IF the program would occupy any address above `$9FFF` (image longer than 38913 bytes including the Load_Address), THEN THE PRG_Assembler SHALL signal an error that the program exceeds the BASIC memory area, and return no PRG_Image.

### Requirement 7: PRG parsing

**User Story:** As a developer, I want to parse a PRG image back into lines, so that I can verify round trips and later load programs into the emulator.

#### Acceptance Criteria

1. WHEN the PRG_Parser reads a PRG_Image, THE PRG_Parser SHALL read bytes 0–1 as the little-endian Load_Address and include it unchanged in the result for any value `$0000`–`$FFFF`.
2. WHEN the PRG_Parser reads a Line_Record, THE PRG_Parser SHALL start at offset 2 for the first record and immediately after the previous record's `$00` terminator for each later one, regardless of the stored Link_Pointer, reading the 2-byte Link_Pointer, the 2-byte line number, the body up to the first `$00`, and that `$00`.
3. WHEN the PRG_Parser reads a Link_Pointer of `$0000`, THE PRG_Parser SHALL stop, treat the program as complete, leave later bytes unparsed, and report the count of those trailing bytes (0 when the link ends the image).
4. IF the image ends before a `$0000` Link_Pointer is read (image shorter than 2 bytes, a Link_Pointer or line number cut off, or a body with no `$00` terminator), THEN THE PRG_Parser SHALL signal a documented error naming the truncation case and the 0-based offset where reading stopped, and return no lines.
5. WHEN the PRG_Parser completes without error, THE PRG_Parser SHALL return the lines in image order, each with its stored line number (0–65535, no reordering, deduplication or range rejection) and its body bytes without the terminator (empty body as zero bytes).
6. IF the Load_Address is not `$0801`, THEN THE PRG_Parser SHALL still parse as in criteria 2–5 and include a warning naming the non-standard Load_Address.
7. IF a record's stored Link_Pointer differs from its expected value, (Load_Address + offset of the next record or of the terminating link − 2) modulo `$10000`, THEN THE PRG_Parser SHALL continue parsing and include one warning per mismatched record giving its line number, the stored value and the expected value.

### Requirement 8: Heuristic lint

**User Story:** As a developer building the repair search, I want a fast, pure heuristic linter that returns structured issues, so that candidate OCR readings of a line can be filtered before more expensive checks.

#### Acceptance Criteria

1. THE Linter SHALL accept any string as one line of BASIC source text (the text after the line number) and SHALL return, without throwing, a list of Lint_Issue records, each with a severity of exactly `error` or `warning`, a category code, a non-empty message, and a 0-based character offset in the range 0 through the text length, ordered by ascending offset and, at equal offsets, by a documented fixed category-code order.
2. WHEN the Tokenizer accepts the supplied text and none of the conditions in criteria 4–8 and 10 hold, THE Linter SHALL return an empty list. This includes the empty string, a leading or trailing colon, and parentheses, `$`, `%`, colons or quotes that lie inside Quoted_Text, DATA_Tail or REM_Tail as applicable.
3. IF the Tokenizer signals an error for text that contains only MVP_Charset characters, THEN THE Linter SHALL include exactly one `error` Lint_Issue with the tokenization-failure category code at offset 0.
4. IF the number of `"` characters before any REM_Tail is odd, so the final Quoted_Text runs to end of line, THEN THE Linter SHALL include exactly one `warning` Lint_Issue with the unterminated-quote category code at the offset of the last such `"`. (An unterminated string at end of line is legal on the C64, hence a warning.)
5. IF a statement contains a `)` with no earlier unmatched `(` in that statement, or a `(` still unmatched at the statement's end, ignoring parentheses in Quoted_Text, DATA_Tail and REM_Tail and delimiting statements by colons outside Quoted_Text and REM_Tail, THEN THE Linter SHALL include one `error` Lint_Issue with the unbalanced-parenthesis category code per unmatched parenthesis, at its offset.
6. IF the text contains characters outside MVP_Charset anywhere, including inside Quoted_Text, DATA_Tail and REM_Tail, THEN THE Linter SHALL include one `error` Lint_Issue with the illegal-character category code per such character, at its offset, and SHALL NOT include a tokenization-failure Lint_Issue.
7. IF the text outside Quoted_Text and REM_Tail contains two colons separated only by zero or more spaces, THEN THE Linter SHALL include one `warning` Lint_Issue with the empty-statement category code at the offset of the second colon of each such pair.
8. IF the Tokenizer accepts the text and a `$` or `%` outside Quoted_Text, DATA_Tail, REM_Tail and keyword tokens (such as `CHR$`) is not preceded, ignoring spaces, by a run of letters and digits that is not part of a keyword token and begins with a letter, THEN THE Linter SHALL include one `error` Lint_Issue with the invalid-variable-name category code at that character's offset (examples: `A$%`, `12$`, `PRINT$`, and the second `$` of `A$ $=1`, which, ignoring spaces, follows the first `$` rather than a letter-led run). Because spaces are ignored here, `A $=1` is not flagged by this criterion: the `$` follows the letter-led run `A`.
9. THE Linter SHALL perform no input or output, SHALL NOT mutate its argument or any state shared between calls, and SHALL return deeply equal results for repeated calls with the same text.
10. IF the Tokenizer accepts the text and a statement outside REM_Tail begins with a letter that is not part of a keyword token, and the first non-space character after that variable name is neither the `=` token nor `(`, THEN THE Linter SHALL include one `error` Lint_Issue with the invalid-variable-name category code at that character's offset, or at the text length if the statement ends there. The variable name is the run of letters and digits not part of a keyword token that begins the statement, together with an optional `$` or `%` type suffix that may be separated from that run by spaces, because the C64 ignores spaces outside Quoted_Text; so `A $=1`, `A %=1` and `A $ =1` (spaces on either or both sides of the suffix) lint clean, and the `=`/`(` check applies to the first non-space character after the suffix. Spaces are accepted only before the `$` or `%` suffix and nothing broader: `AB 1=2` is still reported at the `1`, because `1` is neither a type suffix nor the `=` token nor `(`. A statement begins at the first non-space character of the text, after a colon outside Quoted_Text and REM_Tail, or after a `THEN` or `LET` token. For example, `SCORE=1` crunches to `SC`, the `OR` token and `E=1`, so it is reported at offset 2.
11. THE Linter SHALL assign severity `error` only to the conditions in criteria 3, 5, 6, 8 and 10 and severity `warning` only to those in criteria 4 and 7. A line SHALL pass lint, and a Candidate built from it SHALL have `lintOk` true, if and only if the Linter returns zero `error` Lint_Issue records for it.
12. THE Linter SHALL lint 10,000 distinct lines of 80 MVP_Charset characters each within 1,000 milliseconds, single-threaded, on the project's CI test environment.

### Requirement 9: Listing line parsing

**User Story:** As a developer, I want to split a raw listing line into its parts, so that line number, source text, and printed checksum code are available to later specs.

#### Acceptance Criteria

1. WHEN the Listing_Parser receives a raw listing line that, after trimming leading and trailing space, tab, CR and LF characters, splits on runs of spaces or tabs into at least two tokens, where the first token is 1 to 5 ASCII digits with value 0–63999 and the final token is a valid code token, THE Listing_Parser SHALL return a ListingLine whose `lineNo` is the first token's decimal value (leading zeros allowed, so `00010` yields 10), whose `code` is the final token, whose `text` is the exact substring from the start of the second token through the end of the second-to-last token with interior characters (including runs of spaces) preserved verbatim, and which has no `confidence` field.
2. IF the trimmed raw line is empty, contains a CR or LF, has fewer than two tokens, has a first token that is not 1–5 ASCII digits or whose value exceeds 63999, or has a final token whose length differs from the supplied code length or that contains a character not in the supplied code alphabet (case-sensitive), THEN THE Listing_Parser SHALL return null without throwing.
3. THE Core_Package SHALL export the Listing_Parser as a generic operation taking a raw listing line, a code alphabet (string of permitted code characters) and a code length (integer), so that each DialectPlugin's `parseListingLine` can delegate to it with that dialect's `codeAlphabet` and code length.
4. THE Listing_Parser SHALL treat only the final token as the code and assign every earlier token after the line number to `text`, even when the program text's last token also consists only of code-alphabet characters (for example, with code length 2 and alphabet `ABCD`: `10 GOTO AB CD` yields text `GOTO AB` and code `CD`; `10 AB` yields empty text and code `AB`; `10 PRINT AB X1` yields null).
5. IF the Listing_Parser is called with an empty code alphabet or a code length that is not an integer from 1 to 8, THEN THE Listing_Parser SHALL signal a documented error instead of returning a ListingLine or null.

### Requirement 10: Tokenizer round-trip consistency

**User Story:** As a developer, I want a guaranteed round trip between tokenization and detokenization, so that recovered programs can be displayed and re-tokenized without data loss.

#### Acceptance Criteria

1. WHEN a line composed only of MVP_Charset characters, in which every `?` lies inside Quoted_Text, a DATA_Tail or a REM_Tail, is tokenized and then detokenized, THE Detokenizer output SHALL equal the original line character for character, including every space inside and outside Quoted_Text.
2. WHEN a line composed only of MVP_Charset characters that contains one or more `?` outside Quoted_Text, DATA_Tail and REM_Tail is tokenized and then detokenized, THE Detokenizer output SHALL equal the original line with each such `?` replaced by `PRINT` and every other character unchanged and in order.
3. WHEN a line satisfying the condition of criterion 1 is tokenized, detokenized and tokenized again, THE second Tokenizer output SHALL equal the first byte for byte.
4. WHEN the Tokenizer tokenizes `PRINT#1`, the Detokenizer output for `?#1`, THE Tokenizer SHALL produce `$98 $31`, which differs from the `$99 $23 $31` it produces for `?#1`; this regression case records that byte-level idempotence does not hold for lines with a crunched `?`.
5. THE Core_Package SHALL include fast-check property tests for criteria 1–3 running at least 1000 generated lines each. Generated lines SHALL be 0–80 characters of MVP_Charset, built by concatenating Token_Table keyword texts (excluding Pi_Text), single MVP_Charset characters other than `"`, and Quoted_Text segments, with an unterminated Quoted_Text allowed only as the final segment. For criteria 1 and 3 the generator SHALL emit `?` only inside Quoted_Text; for criterion 2 it SHALL emit no `"` and no `DATA` or `REM` substring, so the expected output is the input with every `?` replaced by `PRINT`.

### Requirement 11: PRG round-trip consistency

**User Story:** As a developer, I want a guaranteed round trip between PRG assembly and parsing, so that stored programs can be reloaded without corruption.

#### Acceptance Criteria

1. WHEN the PRG_Assembler assembles a valid line collection and the PRG_Parser parses the result, THE PRG_Parser SHALL return, without error, the same number of lines with the same line numbers in the same order. A valid line collection has 0 to 100 lines, strictly increasing line numbers in 0–63999, and bodies of 0 to 255 bytes containing no `$00`; the empty collection and empty bodies are valid.
2. WHEN the PRG_Assembler assembles a valid line collection and the PRG_Parser parses the result, THE PRG_Parser SHALL return for each line a body equal in length and content to the input body at the same position.
3. WHEN the PRG_Assembler assembles a valid collection of n lines (1–100) with body lengths L1…Ln, THE PRG_Assembler SHALL write the k-th Link_Pointer as `$0801 + Σ(j=1..k)(5 + Lj)`, so each equals the next record's address and the n-th equals the address of the terminating `$0000` link.
4. WHEN the PRG_Assembler assembles a valid collection of n lines (0–100) with body lengths L1…Ln, THE PRG_Assembler SHALL produce an image exactly `2 + Σ(j=1..n)(5 + Lj) + 2` bytes long ending in the `$0000` link.
5. WHEN the PRG_Parser parses a well-formed PRG_Image and the PRG_Assembler re-assembles the returned lines, THE PRG_Assembler SHALL produce bytes identical to the original image. A well-formed image starts with Load_Address `$0801`, has every Link_Pointer equal to the value in criterion 3, has strictly increasing line numbers in 0–63999, has no `$00` inside a body, and ends with the `$0000` link as its last two bytes.
6. WHEN the PRG_Assembler assembles the empty collection, THE PRG_Assembler SHALL produce exactly `$01 $08 $00 $00`, and the PRG_Parser SHALL parse that image into an empty collection without error.

### Requirement 12: Petcat parity

**User Story:** As a developer, I want a differential test against VICE's petcat, so that I have independent confirmation that the Tokenizer reproduces reference crunch output.

#### Acceptance Criteria

1. WHEN the Petcat_Parity_Test runs and `petcat` is available, THE Petcat_Parity_Test SHALL run a fast-check property of at most 25 runs, each generating a batch of 1 to 100 lines with unique, strictly ascending line numbers in 0–63999 and source text of 1 to 80 MVP_Charset characters, tokenizing the whole batch with exactly one `petcat -w2 -o <output PRG> -- <input listing>` invocation and every line with the Tokenizer.
2. IF the `petcat` PRG for a batch, parsed with the PRG_Parser, has a different line count, a different line number at any position, or body bytes for any line that differ from the Tokenizer output, THEN THE Petcat_Parity_Test SHALL fail, reporting for the first mismatching line its line number, source text, Tokenizer bytes in hex and `petcat` bytes in hex. The test SHALL NOT require equal Load_Address or equal full image bytes.
3. IF `petcat` is not found on the host's PATH, THEN THE Petcat_Parity_Test SHALL be reported by Vitest as skipped, not failed, with a message stating that `petcat` was not found.
4. WHEN the Petcat_Parity_Test writes a batch to the `petcat` input listing, THE Petcat_Parity_Test SHALL convert each line's uppercase text to the letter case that `petcat -w2` maps to unshifted PETSCII letters, so `petcat` emits the same letter bytes (`$41`–`$5A`) as the Tokenizer, inside and outside Quoted_Text; the Tokenizer SHALL receive the original text. The exact flags and case conversion SHALL be verified during implementation and recorded in `docs/decisions.md`.
5. IF a `petcat` invocation exits non-zero, runs longer than 10 seconds, or produces no output PRG, THEN THE Petcat_Parity_Test SHALL fail, not skip, reporting the exit status or timeout and `petcat`'s standard error.
6. IF the `petcat` PRG's Load_Address is `$0801`, THEN THE Petcat_Parity_Test SHALL also fail when any of its Link_Pointers differs from the one at the same position in the image the PRG_Assembler builds from the Tokenizer output for the same batch.
7. THE Petcat_Parity_Test SHALL define a single named top-level list of exactly three excluded input patterns, made up of two petcat divergences confirmed against the C64 ROM and one line-framing rule, each entry carrying an identifier and a one-line reason that cites its requirement clauses, and SHALL apply exclusions to the generated lines only through that list, so that every excluded case stays visible rather than being dropped silently. The two petcat divergences, where petcat differs from the ROM and the Tokenizer matches the ROM, are a `?` the ROM crunches to PRINT outside Quoted_Text, DATA_Tail and REM_Tail (Requirement 3.8) and a colon inside Quoted_Text within a DATA_Tail (Requirement 3.3). The line-framing rule is leading spaces between the line number and the text, which petcat and the ROM both discard as line framing (Requirements 3.6 and 9.1); because the Petcat_Parity_Test gives the Tokenizer the text after the line number, the generator SHALL produce no leading spaces.
8. THE three excluded patterns of criterion 7 SHALL each be confirmed against the Commodore 64 ROM in the `x64sc` emulator by entering the case as a program line and checking both that `LIST` shows the expected text and that the tokenized bytes in BASIC memory from `$0801` equal the expected Tokenizer output: for the two petcat divergences, the Tokenizer output for the line text; for the leading-spaces framing rule, the Tokenizer output for the framed text, which is the text after the line number with the framing spaces removed as in Requirement 9.1 (for example, `10  PRINT` stores `$99`, equal to the Tokenizer output for `PRINT`). The input, emulator bytes, Tokenizer bytes, `LIST` output, VICE version and automation method SHALL be recorded in `docs/decisions.md`. This confirmation is a one-time recorded check and SHALL NOT be required to run in continuous integration.

### Requirement 13: Package scaffolding

**User Story:** As a developer, I want Core_Package scaffolded within a pnpm workspace, so that the code, tests, and types build and run consistently.

#### Acceptance Criteria

1. IF no `pnpm-workspace.yaml` exists at the repository root, THEN THE Core_Package setup SHALL create a workspace root with: a `pnpm-workspace.yaml` listing `packages/*`, `apps/*` and `tools/*`; a private root `package.json` declaring pnpm 10 as package manager, Node 24 or later as engine, and scripts `test` and `typecheck`; a root TypeScript base configuration with strict checking; and a `.gitignore`.
2. THE root `.gitignore` SHALL contain `local/` and `node_modules/` and SHALL NOT contain any pattern matching `.kiro` or a path under it, such that `git check-ignore -v .kiro` and `git check-ignore -v .kiro/specs` each produce no output.
3. THE Core_Package SHALL be at `packages/core` with: a `package.json` named `@revenant/core`, declared as an ES module, with a root exports entry, Vitest and fast-check as dev dependencies, and scripts `test` and `typecheck`; a `tsconfig.json` extending the root base configuration with strict checking kept on; and a Vitest configuration.
4. WHEN a developer runs `pnpm --filter @revenant/core test` from the root, THE Core_Package SHALL run its Vitest suite once in non-watch mode, including property-based tests that import fast-check, exiting 0 if all pass and non-zero otherwise.
5. IF a `pnpm-workspace.yaml` already exists at the root, THEN THE Core_Package setup SHALL preserve the existing content of `pnpm-workspace.yaml`, the root `package.json`, the root TypeScript base configuration and `.gitignore`, adding only missing entries from criteria 1 and 2.
6. WHEN a developer runs `pnpm test` from the root, THE workspace root SHALL run every package's `test` script in non-watch mode without waiting for input, exiting 0 only if all pass.
7. WHEN a developer runs `pnpm typecheck` from the root, THE workspace root SHALL type-check every package with a `typecheck` script without emitting build output, exiting 0 only if no package reports a type error.

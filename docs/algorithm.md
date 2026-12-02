# Checksum algorithm: `compute-c64-proofreader-2`

This file describes, in our own words, how "The New Automatic Proofreader for Commodore"
(COMPUTE! issue 70, March 1986, page 91) computes the two-letter code it shows for each
C64 BASIC line. It describes behaviour only. It contains no program text, DATA values,
machine code or disassembly from the Proofreader (see `.kiro/steering/legal.md`, rule 5).

The behaviour was worked out from a private study of the routine running in `x64sc` and
then checked against the routine itself on more than a thousand of our own lines (see
"What was verified, and how" below). The decisions and evidence are in `docs/decisions.md`,
entry "2026-11-29: Proofreader algorithm study".

## When it runs

The Proofreader hooks the step where BASIC turns a typed line into tokens. Every time the
user presses RETURN on a line, it computes the code from the line exactly as the screen
editor handed it to BASIC, before any keyword is tokenized, and then lets BASIC continue
normally. So `?` and `PRINT` are different text and usually give different codes.

## Inputs

- **The line number** `n`, an integer 0–63999, as BASIC parsed it.
- **The typed line**: every character of the line as entered, from the first character of
  the line number to the last non-space character. For a listing line this is the line
  number written in decimal, then whatever follows it. Our checksum takes `lineNo` and
  `text` and rebuilds the typed line as `<lineNo> <text>` (just `<lineNo>` when the text is
  empty). The space after the number never matters, because of the space rule below.
- **Each character's value** is the byte BASIC's input buffer holds for it. For the MVP
  character set (`$20`–`$5F`) that byte equals the ASCII code: `A` is 65, `0` is 48,
  `"` is 34, and so on.

Trailing spaces never reach the routine: the C64 screen editor drops them when it reads
the line.

## Steps

1. **Seed.** A 16-bit running total starts at the line number itself: its low byte is
   `n mod 256` and its high byte is `floor(n / 256)`.
2. **Scan.** Walk the typed line from its first character, keeping two pieces of state: a
   position counter that starts at 0, and an in-quotes flag that starts off.
   - A quotation mark `"` flips the in-quotes flag. The quotation mark itself is then
     counted like any other character.
   - A space while the in-quotes flag is off is skipped: it adds nothing and does **not**
     advance the position counter.
   - Every other character (including a space while the flag is on) is counted: the
     position counter goes up by 1, and the character's value times the new position is
     added to the total.

   So positions are 1-based and number only the counted characters. The line number's
   digits are scanned too: they are the first counted characters, so the digits of line
   `10` occupy positions 1 and 2, and the first counted character after them is at
   position 3. An unclosed quotation mark leaves the flag on to the end of the line.

3. **Overflow.** Each addition is a 16-bit addition: a carry out of the low byte goes into
   the high byte, and a carry out of the high byte is lost. The total is therefore kept
   modulo 65536.
4. **Fold.** XOR the total's low byte with its high byte, giving one byte `x` (0–255).
5. **Letters.** The code alphabet has 16 letters, indexed 0–15:

   | Index  | 0   | 1   | 2   | 3   | 4   | 5   | 6   | 7   | 8   | 9   | 10  | 11  | 12  | 13  | 14  | 15  |
   | ------ | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
   | Letter | A   | B   | C   | D   | E   | F   | G   | H   | J   | K   | M   | P   | Q   | R   | S   | X   |

   The **first** letter of the code is the letter for the low four bits of `x`
   (`x mod 16`); the **second** letter is the letter for the high four bits
   (`floor(x / 16)`). The alphabet string is `ABCDEFGHJKMPQRSX`, and there are 256
   possible codes.

## Display

The routine moves the cursor to the top-left corner, prints the two letters in reverse
video (screen row 0, columns 0 and 1), turns reverse video off, and restores the screen
editor's state so typing carries on where it was. Lines typed without a line number also
get a code, seeded from whatever line number BASIC last parsed, so those codes depend on
earlier input and mean nothing for a listing.

The routine says nothing about where a magazine prints the code on its page. That layout
is not ours to copy and does not constrain Revenant: our Typesetter prints
`<line number> <program text> <code>` with the code in its own trailing column.

## Consequences worth knowing

- Adding or removing spaces outside quotes never changes the code. Changing the number of
  spaces inside quotes changes the total (each counted space adds 32 times its position
  and moves every later character one position on), so the code usually changes.
- Swapping two adjacent different characters with values `a` (first) and `b`, neither of
  them a quotation mark or a space, changes the 16-bit total by exactly `a − b` (modulo
  65536), which is never 0 for MVP characters. The XOR
  fold can still map the two totals to the same code, so some swaps go undetected; the
  rate is measured by the transposition property test, not claimed here. Swapping a
  character with a neighbouring space outside quotes is only a spacing change and never
  changes the code.
- Because the line number seeds the total and its digits are also scanned, a mistyped line
  number usually changes the code.

## Worked example

Our own line `10 PRINT "HI"` (line number 10, text `PRINT "HI"`). The typed line is
`10 PRINT "HI"`, and the total starts at 10.

| Character | Value | Position | Product | Total after |
| --------- | ----- | -------- | ------- | ----------- |
| `1`       | 49    | 1        | 49      | 59          |
| `0`       | 48    | 2        | 96      | 155         |
| space     | —     | skipped  | —       | 155         |
| `P`       | 80    | 3        | 240     | 395         |
| `R`       | 82    | 4        | 328     | 723         |
| `I`       | 73    | 5        | 365     | 1088        |
| `N`       | 78    | 6        | 468     | 1556        |
| `T`       | 84    | 7        | 588     | 2144        |
| space     | —     | skipped  | —       | 2144        |
| `"`       | 34    | 8        | 272     | 2416        |
| `H`       | 72    | 9        | 648     | 3064        |
| `I`       | 73    | 10       | 730     | 3794        |
| `"`       | 34    | 11       | 374     | 4168        |

4168 is `$1048`: low byte `$48`, high byte `$10`. `$48 XOR $10 = $58`. The low four bits
are 8, giving `J`; the high four bits are 5, giving `F`. The code is **`JF`**, the code
the Proofreader showed for this line (and for `10 PRINT"HI"`, which differs only by an
outside-quote space) in the recorded oracle runs.

The table was computed by hand and re-checked with a throwaway script that prints each
step. A line whose total passes 65535 simply wraps: for our line
`9000 REM ` followed by 70 `Z`s, the total wraps four times and ends at 16458 (`$404A`),
`$4A XOR $40 = $0A`, giving `M` then `A`, and the oracle showed `MA`.

## What was verified, and how

- **Oracle agreement.** A private scratch implementation of exactly the steps above was
  compared with the genuine Proofreader through `tools/oracle` (`runOracle`, `x64sc` VICE
  3.10, stock VICE ROMs) on 2026-11-29. Lines were generated with a fixed-seed generator
  from our own text: uniform MVP characters, quote- and space-heavy text, BASIC-like
  words, and high-value characters that force 16-bit wraparound, with line numbers across
  0–63999 including 0, 255, 256, 9999, 10000 and 63999. Seed 1986 gave 406 lines (400
  generated plus 6 fixed) and agreed on 406 of 406; seed 2026 gave 606 lines and agreed
  on 606 of 606; a repeat run of seed 1986 also agreed on 406 of 406. Of the 1012 lines in
  the first two runs, 566 had an unreduced total above 65535, 576 contained a quotation
  mark and 259 had an unclosed quote. Every letter of `ABCDEFGHJKMPQRSX` appeared, and no
  other letter did.
- **Alternatives rejected.** Scored on the same 1012 recorded codes, each single change to
  the steps fails: not scanning the line-number digits matched 5; letting skipped spaces
  advance the position matched 23; 0-based positions matched 2; putting the high four
  bits first matched 66; reducing modulo 65535 instead of 65536 matched 446; wrapping the
  low byte without carrying into the high byte matched 6.
- **Recorded examples.** 22 of our own lines were run in three fresh emulator sessions,
  which gave identical codes; they are stored with their provenance in
  `packages/dialects/compute-c64-proofreader-2/test/fixtures/oracle-examples.json`.
- **Where the scripts are.** The study and comparison scripts live only under the
  git-ignored `local/` folder, because they work directly on the Proofreader in emulator
  memory. The committed, repeatable form of the agreement check is the oracle-agreement
  property test (checksum-engine task 10.1), which skips when `x64sc` or
  `local/proofreader.bas` is absent.

## Incremental form, used by the repair search

The repair engine (`@revenant/repair`) tries many readings of one OCR line, each a few
characters away from what OCR read. It does not have to rescan the line for each one,
because the total before the fold (steps 1–3) is a weighted sum:

`total = (seed + Σ value(c) × weight(c)) mod 65536`

The seed is the line number plus the contribution of its own digits, so it is fixed for
a given line number. Each character of the statement text has a weight:

- its 1-based counted position, if the scan counts it (any non-space character, and a
  space inside quotes);
- 0 for a space outside quotes, which the scan skips;
- 0 for a trailing space, at or after the last non-space character, because the screen
  editor drops it before the scan.

**Substitutions that keep the structure.** Suppose one character at a counted position
`p` changes from value `a` to value `b`, and neither the old nor the new character is a
space or a quotation mark. The quote state does not flip, no space starts or stops being
skipped, and the last non-space character stays where it was. Every other character
therefore keeps its weight, and the total changes by exactly `(b − a) × p`, modulo 65536. Several such substitutions in one reading add up: the new total is the old total
plus the sum of their changes, reduced modulo 65536. Steps 4 and 5 (fold and letters)
then give the new code as usual.

**Structural characters need a full recomputation.** The space and the quotation mark are
structural. Changing a quotation mark into something else, or something else into one,
flips the quote state for the rest of the line, so later spaces start or stop counting
and every later position can move. Changing a space into another character, or another
character into a space, adds or removes a counted character (and can move the end of the
line), which shifts every later position by one. For these the weights of other
characters change, so the total has to be computed again from the start. A weight of 0
on a space means only that the space adds nothing as it stands; it is not the weight a
replacement character would get there.

A different line number changes the seed, the digits scanned and, when the number of
digits changes, every position in the text. The repair engine treats each candidate line
number as a new base and scans the text once for it. The code letters never enter the
total, so a reading that changes only the code letters needs no new total at all.

**How the search uses it.** For each line read by OCR, the engine asks the dialect once
(per candidate line number) for the base total and the weight of every text character.
A candidate that changes only non-structural text characters then costs one
multiplication and one addition per changed character, plus the fold and the letter
lookup, instead of a scan of the whole line. A candidate that touches a space or a
quotation mark is scanned in full. A dialect that does not describe its checksum this way
is checked with its plain checksum for every candidate, and gets the same results, only
more slowly.

Example, using the worked example above: `10 PRINT "HI"` has total 4168, and its last
`I` (value 73) is at counted position 10. Reading that `I` as `O` (value 79) changes the
total by `(79 − 73) × 10 = 60`, to 4228 (`$1084`). `$84 XOR $10 = $94`, so the code of
`10 PRINT "HO"` is `E` (low four bits 4) then `K` (high four bits 9): **`EK`**, the same
as a full scan gives.

The dialect states this form in its `linearChecksum` member, and a property test
(repair-loop Property 11) checks for generated line numbers and texts that the weighted
sum gives the same code as the checksum itself, and that a single non-structural
substitution updated this way gives the same total as a full recomputation. See
`docs/decisions.md`, entry "2026-12-02: `LinearChecksum` hook and the dialect's
`linear.ts`".

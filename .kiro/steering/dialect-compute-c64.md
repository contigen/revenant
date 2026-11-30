---
inclusion: fileMatch
fileMatchPattern: ['packages/dialects/**', 'tools/oracle/**']
---

# Dialect: COMPUTE! C64, "The New Automatic Proofreader" (March 1986)

Dialect id: `compute-c64-proofreader-2`.

Source: COMPUTE! issue 70, March 1986, page 91, "The New Automatic Proofreader For Commodore",
https://www.atarimagazines.com/compute/issue70/096_1_The_New_Automatic_Proofreader_For_Commodore.php
(the page heading reads "COMPUTE! ISSUE 70 / MARCH 1986 / PAGE 91"; an earlier citation of
COMPUTE!'s Gazette, February 1986, was corrected on 2026-11-29, see `docs/decisions.md`,
"2026-11-29: Proofreader algorithm study").

This file records what we know and what we do not yet know about how this Proofreader
computes the code printed beside each listing line. Everything below is written in our own
words. Do not guess an UNKNOWN item, and do not write code that silently picks one answer.
Make the choice an explicit, named parameter until the evidence rule below settles it.
The full behaviour, with a worked example, is in `docs/algorithm.md`.

## KNOWN

- The code is computed from the line as the user typed it, before the C64 tokenizes it.
- A running total of two bytes starts from the line number: one byte starts at the line
  number's low byte, the other at its high byte.
- For each character, its value times its position in the line is added to the total.
- Spaces outside quotes are skipped. Spaces inside quotes count like any other character.
- At the end the two bytes are combined with XOR, and the result is shown as two letters.
- Typing a keyword abbreviation instead of the full keyword gives a different code.
- The Proofreader format used before COMPUTE! issue 70 (March 1986) is incompatible with
  this one. Codes from earlier issues cannot be checked with this dialect.

Resolved by the checksum-engine Algorithm_Study (evidence: `docs/decisions.md`,
"2026-11-29: Proofreader algorithm study"; 1012 of 1012 oracle lines agreed):

- **Line-number digits are scanned as text.** The typed line is `<lineNo> <text>`, and its
  digits are the first counted characters, in addition to seeding the total.
- **Position is 1-based and counts only counted characters.** A skipped space (outside
  quotes) does not advance the position. A `"` flips the in-quotes state and is itself
  counted; an unclosed quote stays open to the end of the line.
- **Character value** is the input-buffer byte, which equals the ASCII code for the MVP
  character set (`$20`-`$5F`).
- **Overflow:** the total is one 16-bit number (low byte carries into the high byte, the
  carry out of the high byte is lost), so it is kept modulo 65536. The seed is the line
  number itself.
- **Letters:** `x` = low byte XOR high byte. The first letter is `ALPHABET[x mod 16]`, the
  second is `ALPHABET[floor(x / 16)]`, with `ALPHABET = "ABCDEFGHJKMPQRSX"` (16 letters,
  256 possible codes).
- **On-screen display:** the code appears in reverse video at screen row 0, columns 0-1.

## UNKNOWN

- How the code is laid out on the printed magazine page (column, spacing, separators).
  Deliberately left unresolved: the routine does not define it, the magazine's layout is
  not ours to copy, and it does not constrain our Typesetter's layout (see below).

## Evidence rule

An UNKNOWN item moves to KNOWN only when the evidence is recorded in `docs/decisions.md`,
for example an oracle run in `tools/oracle` against the git-ignored `local/proofreader.bas`.
When that happens, update this file in the same change and cite the decisions entry. The
checksum-engine spec (`.kiro/specs/checksum-engine/`) owns these questions and updates
this file as it resolves them.

## Scope notes for this project

- MVP corpus lines avoid PETSCII control and graphics characters, so the first
  implementation only needs printable characters.
- Corpus text is entered in uppercase, with every keyword typed in full (no abbreviations).
- Our Typesetter prints each line as `<line number> <program text> <code>`, with the code
  in its own column to the right of the program text. This is our layout, not a claim about
  the magazine's layout (see the UNKNOWN item).

## Never in the repository

No Proofreader program text, no DATA values from it, no binary of it and no disassembly of
it, in this file or anywhere else (see `.kiro/steering/legal.md`). The oracle reads the
real program only from `local/proofreader.bas`, which is git-ignored and may be absent.

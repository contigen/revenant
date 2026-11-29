---
inclusion: fileMatch
fileMatchPattern: ["packages/dialects/**", "tools/oracle/**"]
---

# Dialect: COMPUTE!'s Gazette C64, "The New Automatic Proofreader" (February 1986)

Dialect id: `compute-c64-proofreader-2`.

Source: COMPUTE!'s Gazette, February 1986, "The New Automatic Proofreader For Commodore",
https://www.atarimagazines.com/compute/issue70/096_1_The_New_Automatic_Proofreader_For_Commodore.php

This file records what we know and what we do not yet know about how this Proofreader
computes the code printed beside each listing line. Everything below is written in our own
words. Do not guess an UNKNOWN item, and do not write code that silently picks one answer.
Make the choice an explicit, named parameter until the evidence rule below settles it.

## KNOWN

- The code is computed from the line as the user typed it, before the C64 tokenizes it.
- A running total of two bytes starts from the line number: one byte starts at the line
  number's low byte, the other at its high byte.
- For each character, its value times its position in the line is added to the total.
- Spaces outside quotes are skipped. Spaces inside quotes count like any other character.
- At the end the two bytes are combined with XOR, and the result is shown as two letters.
- Typing a keyword abbreviation instead of the full keyword gives a different code.
- The Proofreader format used before February 1986 is incompatible with this one. Codes
  from earlier issues cannot be checked with this dialect.

## UNKNOWN (to be resolved by the checksum-engine spec)

- Whether the digits of the line number are also scanned as text and added to the total.
- Whether skipped spaces still advance the position counter, and whether the position
  starts at 0 or at 1.
- What happens when a byte of the total overflows: wrap at 256, another modulus, or carry
  into the other byte.
- The exact mapping from the combined byte to the two letters, and the full set of letters
  that can appear in a code.
- How the code is laid out on the printed page (column, spacing, separators).

## Evidence rule

An UNKNOWN item moves to KNOWN only when the evidence is recorded in `docs/decisions.md`,
for example an oracle run in `tools/oracle` against the git-ignored `local/proofreader.bas`.
When that happens, update this file in the same change and cite the decisions entry. The
checksum-engine spec (`.kiro/specs/checksum-engine/`) owns these questions and will update
this file as it resolves them.

## Scope notes for this project

- MVP corpus lines avoid PETSCII control and graphics characters, so the first
  implementation only needs printable characters.
- Corpus text is entered in uppercase, with every keyword typed in full (no abbreviations).
- Our Typesetter prints each line as `<line number> <program text> <code>`, with the code
  in its own column to the right of the program text. This is our layout, not a claim about
  the magazine's layout (see the last UNKNOWN item).

## Never in the repository

No Proofreader program text, no DATA values from it, no binary of it and no disassembly of
it, in this file or anywhere else (see `.kiro/steering/legal.md`). The oracle reads the
real program only from `local/proofreader.bas`, which is git-ignored and may be absent.

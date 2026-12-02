/**
 * OCR confusion map for the `compute-c64-proofreader-2` dialect (Req 4).
 *
 * Each key is a character and each value lists the characters OCR may confuse
 * it with. The repair loop expands a misread line by swapping a character for
 * the members of its set and re-checking the line's checksum.
 *
 * The map is symmetric: if `b` is in the set for `a`, then `a` is in the set
 * for `b`. OCR can read a true `0` as `O` or a true `O` as `0`, and the repair
 * loop only sees the OCR output, so it needs both directions. The design shows
 * only the forward starter mappings (Req 4.2); the reverse entries below are
 * their mirror images and add no new confusions.
 *
 * The repair-loop spec adds the letter pairs `O`/`D` and `O`/`Q` in both
 * directions (Req 15.1). OCR confuses these round letters with each other
 * directly, not only through the digit `0`, and a single swap from the
 * starter sets could not reach a true `D` or `Q` from a misread `O`.
 *
 * Data only: Revenant's own choices, with no text taken from the Proofreader
 * listing or the magazine (Req 4.3, 12.5). Edit this file to tune the sets;
 * the checksum function and the dialect wiring do not change (Req 4.4).
 * The object and every array are frozen.
 */
const sets: Record<string, string[]> = {
  // Starter mappings (Req 4.2).
  '0': ['O', 'D', 'Q'],
  '1': ['I', 'l', '|', '7'],
  '5': ['S'],
  '8': ['B'],
  '2': ['Z'],
  '6': ['G'],
  ',': ['.', ';'],
  ':': [';'],
  '"': ["'"],

  // Reverse of the starter mappings, plus the O/D and O/Q letter pairs
  // (Req 15.1).
  O: ['0', 'D', 'Q'],
  D: ['0', 'O'],
  Q: ['0', 'O'],
  I: ['1'],
  l: ['1'],
  '|': ['1'],
  '7': ['1'],
  S: ['5'],
  B: ['8'],
  Z: ['2'],
  G: ['6'],
  '.': [','],
  ';': [',', ':'],
  "'": ['"'],
}

for (const members of Object.values(sets)) Object.freeze(members)

export const CONFUSION_SETS: Record<string, string[]> = Object.freeze(sets)

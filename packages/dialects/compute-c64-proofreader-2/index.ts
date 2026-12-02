/**
 * The `compute-c64-proofreader-2` dialect plugin (Req 1.7, 2.1).
 *
 * @packageDocumentation
 */
import {
  crunch,
  parseListingLine,
  type DialectPlugin,
  type ListingLine,
} from '@revenant/core'
import { CODE_ALPHABET, CODE_LENGTH, checksum } from './checksum.ts'
import { CONFUSION_SETS } from './confusion-sets.ts'
import { LINEAR_CHECKSUM } from './linear.ts'

/**
 * Dialect plugin for the two-letter codes of "The New Automatic Proofreader
 * for Commodore" (COMPUTE! issue 70, March 1986) on the C64 (Req 2.1).
 *
 * ## Listing layout (Req 5)
 *
 * Revenant prints and parses each line of a listing in this dialect as
 *
 * ```text
 * <line number> <program text> <code>
 * ```
 *
 * - `<line number>`: a decimal line number, 0-63999, followed by a single
 *   space.
 * - `<program text>`: the statement text exactly as typed, drawn only from
 *   MVP_Charset (`$20`-`$5F`): no PETSCII control or graphics characters,
 *   and no keyword abbreviations other than `?` for `PRINT` (Req 5.3).
 * - `<code>`: the `CODE_LENGTH`-letter code over `CODE_ALPHABET`, the final
 *   token, separated from the text by whitespace. The code sits in its own
 *   column and is not part of the typed text: it is not typed into the C64
 *   and is not passed to `checksum`.
 *
 * `parseListingLine` assigns the final token to `code` and the text between
 * the line number and the code to `text`, following the `@revenant/core`
 * `parseListingLine` final-token rule (Req 5.2). It returns `null`, never
 * throws, for a line that does not fit this layout.
 *
 * This layout is Revenant's own. Where the magazine printed the code beside
 * its lines does not constrain it (Req 5.4).
 *
 * ## Members
 *
 * - `checksum(lineNo, text)` computes the code for a line typed as
 *   `<line number> <program text>`; it throws `ChecksumInputError` for a line
 *   number outside 0-63999 or a character outside MVP_Charset (Req 2.8).
 * - `tokenize(text)` is `@revenant/core`'s `crunch` (Req 2.4).
 * - `confusionSets` is the dialect's OCR confusion map (Req 4).
 * - `linearChecksum` is the weighted-sum form of `checksum` that the repair
 *   engine updates incrementally (`linear.ts`; repair-loop Req 8.2).
 */
export const computeC64Proofreader2: DialectPlugin = {
  id: 'compute-c64-proofreader-2',
  codeAlphabet: CODE_ALPHABET,
  confusionSets: CONFUSION_SETS,
  parseListingLine: (raw: string): ListingLine | null =>
    parseListingLine(raw, CODE_ALPHABET, CODE_LENGTH),
  checksum,
  linearChecksum: LINEAR_CHECKSUM,
  tokenize: (text: string): Uint8Array => crunch(text),
  emulatorProfile: 'c64',
}

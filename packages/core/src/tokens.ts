/**
 * The BASIC V2 token table: the single authoritative keyword-to-byte mapping
 * shared by the tokenizer and the detokenizer (Req 2.5).
 *
 * @packageDocumentation
 */

/**
 * Text form of the pi token byte `$FF` (`π`, U+03C0) (Req 2.2).
 *
 * `π` is not a crunchable keyword: it lies outside MVP_Charset, so the
 * tokenizer rejects it (Req 5.3), and the detokenizer maps `$FF` to it
 * directly (Req 4.2). It is therefore not part of {@link TOKEN_TABLE}.
 */
export const PI_TEXT = '\u03C0'

/** One BASIC V2 keyword and the token byte it crunches to. */
export interface TokenEntry {
  /** Token byte, `$80`–`$CB`. */
  readonly byte: number
  /** Uppercase keyword spelling exactly as listed, e.g. `INPUT#` or `TAB(`. */
  readonly text: string
}

/**
 * The 76 BASIC V2 keyword entries, bytes `$80`–`$CB`, in ascending byte order
 * (Req 2.1, 2.3).
 *
 * Order matters: the tokenizer tests keywords in this order and takes the
 * first whose full spelling matches, which reproduces the C64 ROM crunch
 * routine (e.g. `INPUT#` → `$84` before `INPUT` → `$85`, and `GOTO` → `$89`
 * rather than `GO` → `$CB`).
 */
export const TOKEN_TABLE: readonly TokenEntry[] = Object.freeze(
  [
    { byte: 0x80, text: 'END' },
    { byte: 0x81, text: 'FOR' },
    { byte: 0x82, text: 'NEXT' },
    { byte: 0x83, text: 'DATA' },
    { byte: 0x84, text: 'INPUT#' },
    { byte: 0x85, text: 'INPUT' },
    { byte: 0x86, text: 'DIM' },
    { byte: 0x87, text: 'READ' },
    { byte: 0x88, text: 'LET' },
    { byte: 0x89, text: 'GOTO' },
    { byte: 0x8a, text: 'RUN' },
    { byte: 0x8b, text: 'IF' },
    { byte: 0x8c, text: 'RESTORE' },
    { byte: 0x8d, text: 'GOSUB' },
    { byte: 0x8e, text: 'RETURN' },
    { byte: 0x8f, text: 'REM' },
    { byte: 0x90, text: 'STOP' },
    { byte: 0x91, text: 'ON' },
    { byte: 0x92, text: 'WAIT' },
    { byte: 0x93, text: 'LOAD' },
    { byte: 0x94, text: 'SAVE' },
    { byte: 0x95, text: 'VERIFY' },
    { byte: 0x96, text: 'DEF' },
    { byte: 0x97, text: 'POKE' },
    { byte: 0x98, text: 'PRINT#' },
    { byte: 0x99, text: 'PRINT' },
    { byte: 0x9a, text: 'CONT' },
    { byte: 0x9b, text: 'LIST' },
    { byte: 0x9c, text: 'CLR' },
    { byte: 0x9d, text: 'CMD' },
    { byte: 0x9e, text: 'SYS' },
    { byte: 0x9f, text: 'OPEN' },
    { byte: 0xa0, text: 'CLOSE' },
    { byte: 0xa1, text: 'GET' },
    { byte: 0xa2, text: 'NEW' },
    { byte: 0xa3, text: 'TAB(' },
    { byte: 0xa4, text: 'TO' },
    { byte: 0xa5, text: 'FN' },
    { byte: 0xa6, text: 'SPC(' },
    { byte: 0xa7, text: 'THEN' },
    { byte: 0xa8, text: 'NOT' },
    { byte: 0xa9, text: 'STEP' },
    { byte: 0xaa, text: '+' },
    { byte: 0xab, text: '-' },
    { byte: 0xac, text: '*' },
    { byte: 0xad, text: '/' },
    { byte: 0xae, text: '^' },
    { byte: 0xaf, text: 'AND' },
    { byte: 0xb0, text: 'OR' },
    { byte: 0xb1, text: '>' },
    { byte: 0xb2, text: '=' },
    { byte: 0xb3, text: '<' },
    { byte: 0xb4, text: 'SGN' },
    { byte: 0xb5, text: 'INT' },
    { byte: 0xb6, text: 'ABS' },
    { byte: 0xb7, text: 'USR' },
    { byte: 0xb8, text: 'FRE' },
    { byte: 0xb9, text: 'POS' },
    { byte: 0xba, text: 'SQR' },
    { byte: 0xbb, text: 'RND' },
    { byte: 0xbc, text: 'LOG' },
    { byte: 0xbd, text: 'EXP' },
    { byte: 0xbe, text: 'COS' },
    { byte: 0xbf, text: 'SIN' },
    { byte: 0xc0, text: 'TAN' },
    { byte: 0xc1, text: 'ATN' },
    { byte: 0xc2, text: 'PEEK' },
    { byte: 0xc3, text: 'LEN' },
    { byte: 0xc4, text: 'STR$' },
    { byte: 0xc5, text: 'VAL' },
    { byte: 0xc6, text: 'ASC' },
    { byte: 0xc7, text: 'CHR$' },
    { byte: 0xc8, text: 'LEFT$' },
    { byte: 0xc9, text: 'RIGHT$' },
    { byte: 0xca, text: 'MID$' },
    { byte: 0xcb, text: 'GO' },
  ].map((entry): TokenEntry => Object.freeze(entry)),
)

/**
 * Reverse map from token byte (`$80`–`$CB`) to keyword text, derived from
 * {@link TOKEN_TABLE} at module load. Used by the detokenizer (Req 2.5, 4.1).
 */
export const KEYWORD_BY_BYTE: ReadonlyMap<number, string> = new Map(
  TOKEN_TABLE.map((entry) => [entry.byte, entry.text]),
)

/**
 * Keyword entries bucketed by the char code of their first character, derived
 * from {@link TOKEN_TABLE} at module load. Within each bucket the entries keep
 * ascending byte order, so the tokenizer's first match in a bucket is the same
 * as its first match over the whole table (Req 2.3).
 */
export const KEYWORDS_BY_FIRST_CHAR: ReadonlyMap<number, readonly TokenEntry[]> =
  buildFirstCharIndex(TOKEN_TABLE)

function buildFirstCharIndex(
  table: readonly TokenEntry[],
): ReadonlyMap<number, readonly TokenEntry[]> {
  const buckets = new Map<number, TokenEntry[]>()
  for (const entry of table) {
    const firstChar = entry.text.charCodeAt(0)
    const bucket = buckets.get(firstChar)
    if (bucket === undefined) {
      buckets.set(firstChar, [entry])
    } else {
      bucket.push(entry)
    }
  }
  const frozen = new Map<number, readonly TokenEntry[]>()
  for (const [firstChar, bucket] of buckets) {
    frozen.set(firstChar, Object.freeze(bucket))
  }
  return frozen
}

/**
 * Placeholder_Notation for a byte the detokenizer does not expand to a
 * keyword: `{$XX}` with two-digit uppercase hex, e.g. `placeholder(0xCC)`
 * returns `'{$CC}'` (Req 2.4, 4.6).
 *
 * @param byte - A byte value, 0–255. Callers pass `$80`–`$FE`.
 */
export function placeholder(byte: number): string {
  return `{$${byte.toString(16).toUpperCase().padStart(2, '0')}}`
}

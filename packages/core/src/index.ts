/**
 * Public entry point of `@revenant/core` (Req 1.6).
 *
 * Re-exports the shared domain types, the BASIC V2 token table, the
 * tokenizer and detokenizer, the PRG assembler and parser, the listing-line
 * parser and the linter. Names are listed explicitly so that helpers used
 * only between modules (such as `crunchWithMap`, `CrunchState` and the
 * linter's scanner context) stay out of the public surface.
 *
 * @packageDocumentation
 */

// Shared domain types (Req 1).
export type {
  Candidate,
  DialectPlugin,
  LineResult,
  LinearChecksum,
  LineStatus,
  ListingLine,
} from './types.ts'

// Token table: the single keyword-to-byte mapping (Req 2).
export type { TokenEntry } from './tokens.ts'
export { KEYWORD_BY_BYTE, PI_TEXT, TOKEN_TABLE, placeholder } from './tokens.ts'

// Tokenizer (Req 3, 5).
export type {
  EscapeHandler,
  EscapeResult,
  TokenizeOptions,
} from './tokenize.ts'
export {
  CharsetError,
  MVP_CHARSET_MAX,
  MVP_CHARSET_MIN,
  crunch,
} from './tokenize.ts'

// Detokenizer (Req 4).
export { detokenize } from './detokenize.ts'

// PRG assembler and parser (Req 6, 7).
export type {
  ParsedPrgLine,
  PrgAssemblyErrorKind,
  PrgLine,
  PrgParseErrorKind,
  PrgParseResult,
  PrgParseWarning,
} from './prg.ts'
export {
  LOAD_ADDRESS,
  PrgAssemblyError,
  PrgParseError,
  assemblePrg,
  parsePrg,
} from './prg.ts'

// Listing-line parser (Req 9).
export { ListingParserConfigError, parseListingLine } from './listing.ts'

// Linter (Req 8).
export type { LintCategory, LintIssue, LintSeverity } from './lint.ts'
export { CATEGORY_ORDER, SEVERITY_BY_CATEGORY, lint, lintOk } from './lint.ts'

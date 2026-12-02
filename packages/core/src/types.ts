/**
 * Shared domain types for Revenant.
 *
 * These are compile-time contracts only (Requirement 1). The OCR, repair,
 * dialect and emulator specs import them from `@revenant/core` so that every
 * stage of the pipeline agrees on one type layer.
 *
 * @packageDocumentation
 */

/**
 * One line of a printed type-in listing, as read from the page.
 *
 * Requirement 1.1.
 */
export interface ListingLine {
  /** BASIC line number, 0–63999. */
  lineNo: number;
  /** Statement text, without the line number or the checksum code. */
  text: string;
  /** Checksum code printed alongside the line by the magazine's checker. */
  code: string;
  /**
   * Optional OCR confidence, one entry per character of {@link ListingLine.text},
   * each in the range 0.0–1.0.
   */
  confidence?: number[];
}

/**
 * A proposed correction of a {@link ListingLine}.
 *
 * Requirement 1.2.
 */
export interface Candidate {
  /** BASIC line number of the candidate. */
  lineNo: number;
  /** Candidate statement text. */
  text: string;
  /** Checksum code associated with the candidate. */
  code: string;
  /**
   * Non-negative integer count of character edits from the source
   * {@link ListingLine} to this candidate.
   */
  edits: number;
  /** `true` when the candidate text produced zero lint errors. */
  lintOk: boolean;
}

/**
 * Resolution status of a listing line.
 *
 * - `VERIFIED`: the line is resolved and its checksum matches.
 * - `AMBIGUOUS`: more than one candidate remains plausible.
 * - `UNRESOLVED`: no acceptable candidate was found.
 *
 * Any other string is a type error. Requirement 1.3.
 */
export type LineStatus = 'VERIFIED' | 'AMBIGUOUS' | 'UNRESOLVED';

/**
 * The outcome of processing one {@link ListingLine}.
 *
 * Requirement 1.4.
 */
export interface LineResult {
  /** The line as read from the listing. */
  source: ListingLine;
  /** Resolution status of the line. */
  status: LineStatus;
  /** Candidate corrections considered for the line. May be empty. */
  candidates: Candidate[];
  /**
   * The candidate selected as the resolved line. When present it is an
   * element of {@link LineResult.candidates}.
   */
  chosen?: Candidate;
}

/**
 * Optional description of a dialect checksum that is a weighted sum, so the
 * repair engine can update a line's checksum incrementally instead of
 * recomputing it for every candidate text.
 *
 * Substituting a character that is not in {@link LinearChecksum.structural}
 * at index `i` from value `a` to value `b` changes the total by
 * `(b − a) × weights[i]` modulo {@link LinearChecksum.modulus}; any change that
 * touches or places a structural character needs a fresh
 * {@link LinearChecksum.analyse}. For every line number and text,
 * `codeOf(analyse(lineNo, text).total)` equals the plugin's
 * `checksum(lineNo, text)`.
 *
 * Requirement 8.1 (repair-loop spec).
 */
export interface LinearChecksum {
  /** Modulus the running total is reduced by (for example 65536). */
  readonly modulus: number;
  /** Characters whose substitution can change other characters' weights. */
  readonly structural: string;
  /** Base total and one weight per UTF-16 code unit of `text`. */
  analyse: (lineNo: number, text: string) => { total: number; weights: readonly number[] };
  /** Map a reduced total to the dialect's code string. */
  codeOf: (total: number) => string;
}

/**
 * Contract a BASIC dialect (and its magazine checksum scheme) implements so the
 * pipeline can parse, verify and tokenize listings in that dialect.
 *
 * Requirement 1.5.
 */
export interface DialectPlugin {
  /** Unique identifier of the dialect plugin. */
  id: string;
  /** String containing every character permitted in a checksum code. */
  codeAlphabet: string;
  /**
   * Maps a character (or character sequence) to the strings OCR may confuse
   * it with.
   */
  confusionSets: Record<string, string[]>;
  /**
   * Splits a raw listing line into a {@link ListingLine}, or returns `null`
   * when the line cannot be parsed.
   */
  parseListingLine: (raw: string) => ListingLine | null;
  /** Computes the checksum code for a line number and statement text. */
  checksum: (lineNo: number, text: string) => string;
  /** Tokenizes statement text into the dialect's token bytes. */
  tokenize: (text: string) => Uint8Array;
  /** Emulator profile used to run programs in this dialect. */
  emulatorProfile: 'c64';
  /**
   * Optional incremental form of {@link DialectPlugin.checksum}. A dialect
   * without it is evaluated with `checksum` alone.
   */
  linearChecksum?: LinearChecksum;
}

/**
 * Public entry point of `@revenant/repair` (repair-loop Req 2).
 *
 * This barrel is the fixed contract the `ocr-adapters` spec builds against.
 * Names are listed explicitly so that helpers shared only between modules
 * (`searchLine`, `codeLength`, `pagePass`, `settlePage`, `compareCandidates`
 * and `levenshtein`) stay out of the public surface.
 *
 * @packageDocumentation
 */

// Split and normalise one OCR line (Req 3.1, 3.2, 4).
export type {
  PositionKind,
  Position,
  RawLine,
  Reading,
  SplitFailure,
  SplitResult,
} from './split.ts'
export { RepairInputError, formatRawLine, splitRawLine } from './split.ts'

// Search result types carried by every Line_Repair (Req 5, 6).
export type { Change, SearchStats } from './search.ts'

// Line and page repair (Req 2.1–2.3, 3.3–3.5, 7, 9).
export type {
  CandidateOrigin,
  ConfidenceNote,
  LineRepair,
  PageOrdering,
  PageRepair,
  RepairCandidate,
  RepairOptions,
  Resolution,
  UnresolvedReason,
} from './repair.ts'
export {
  DEFAULT_MAX_CANDIDATES,
  DEFAULT_MAX_EDITS,
  MAX_EDITS_LIMIT,
  RepairOptionsError,
  repairLine,
  repairPage,
} from './repair.ts'

// Selection, manual edit, exclusion and export (Req 10).
export type { EditOutcome, EditRejection, LineEdit } from './select.ts'
export {
  RepairSelectionError,
  chooseCandidate,
  editLine,
  excludeLine,
  exportable,
} from './select.ts'

// Boot-failure reopen (Req 11).
export type { BootFailure } from './boot.ts'
export { parseBootFailure, reopenFromBootFailure } from './boot.ts'

// Synthetic noise injector (Req 12).
export type { InjectedLine, NoiseProfile, NoiseTruth } from './noise.ts'
export { DEFAULT_NOISE_PROFILE, injectNoise } from './noise.ts'

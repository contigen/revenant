/**
 * Public entry point of `@revenant/typesetter` (Req 1.1).
 *
 * Re-exports the program parser, the page layout and the HTML, PDF and
 * truth renderers. Each module is imported with an explicit `.ts` path so
 * the package loads under Node's type stripping without a build (Req 2.2).
 *
 * @packageDocumentation
 */

// Program parser and canonical formatter (Req 3, 4, 5).
export type {
  ProgramLine,
  TypesetInputErrorDetails,
  TypesetInputErrorKind,
} from './program.ts'
export {
  TYPED_LIMIT,
  TypesetInputError,
  formatProgram,
  isListingCanonical,
  parseProgram,
  typedLine,
} from './program.ts'

// Page layout and Page_Text (Req 6).
export type {
  Page,
  PageLayout,
  Row,
  TypesetOptionsErrorKind,
} from './layout.ts'
export {
  CODE_GAP,
  LayoutSelfCheckError,
  PROGRAM_COLUMN,
  ROWS_PER_PAGE,
  TypesetOptionsError,
  layout,
  pageText,
} from './layout.ts'

// HTML renderer (Req 7).
export { renderHtml } from './html.ts'

// PDF renderer (Req 8).
export { renderPdf } from './pdf.ts'

// Truth file (Req 10).
export type { TruthFile, TruthLine, TruthProvenance } from './truth.ts'
export { buildTruth, renderTruth } from './truth.ts'

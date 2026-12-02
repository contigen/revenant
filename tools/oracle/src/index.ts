/**
 * Public entry point of `@revenant/oracle` (Req 8.1).
 *
 * Re-exports the Oracle_Harness from `./oracle.ts`: `oracleAvailable()`
 * and `runOracle(lines)` plus their types, the input validator and the
 * session class for experiments, and the headless `x64sc` session with its
 * PATH lookup (`X64scSession`, `findX64sc`).
 *
 * @packageDocumentation
 */
export type {
  OracleInputErrorKind,
  OracleLine,
  OracleOptions,
  OracleResult,
} from './oracle.ts'
export {
  MAX_TYPED_LENGTH,
  NEW_EVERY,
  OracleInputError,
  OracleSession,
  PROOFREADER_PATH,
  REPO_ROOT,
  loaderImage,
  oracleAvailable,
  oracleUnavailableReason,
  runOracle,
  typedLine,
} from './oracle.ts'
// Headless x64sc driver, for the Typesetter's boot smoke test (Req 14.6).
export type { X64scOptions } from './x64sc.ts'
export { X64scSession, findX64sc } from './x64sc.ts'

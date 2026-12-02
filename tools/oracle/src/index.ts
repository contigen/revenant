/**
 * Public entry point of `@revenant/oracle` (Req 8.1).
 *
 * Re-exports the Oracle_Harness from `./oracle.ts`: `oracleAvailable()`
 * and `runOracle(lines)` plus their types, the input validator and the
 * session class for experiments.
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

/**
 * Public entry point of `@revenant/dialects`: one `DialectPlugin` value per
 * dialect (Req 1.7), and the registry that looks a dialect up by its id
 * (typesetter-corpus Req 3).
 *
 * @packageDocumentation
 */
import type { DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '../compute-c64-proofreader-2/index.ts'

export { computeC64Proofreader2 } from '../compute-c64-proofreader-2/index.ts'

/**
 * Every dialect plugin this package ships, in a frozen list. No two entries
 * share an `id` (Req 3.1, 3.3).
 */
export const DIALECTS: readonly DialectPlugin[] = Object.freeze([
  computeC64Proofreader2,
])

/**
 * Returns the plugin in {@link DIALECTS} whose `id` equals `id` exactly
 * (case-sensitive), or `undefined` when none does (Req 3.1, 3.2).
 */
export function findDialect(id: string): DialectPlugin | undefined {
  return DIALECTS.find(dialect => dialect.id === id)
}

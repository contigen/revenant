// Feature: checksum-engine, Property 7: Conformance — determinism and purity
//
// For all generated lines, two successive calls to
// `plugin.checksum(lineNo, text)` return equal strings and leave the input
// arguments unchanged. The generic suite computes the checksum of a second,
// unrelated line between the two calls, so state carried from one call to the
// next would show up as a mismatch.
//
// **Validates: Requirements 2.6, 9.5, 9.6**
// - 2.6: `checksum` is deterministic and pure.
// - 9.5: the property comes from the generic conformance suite in
//   `packages/dialects/test/conformance.ts`, instantiated for this dialect.
// - 9.6: it runs as a fast-check property under Vitest.
import { computeC64Proofreader2 } from '@revenant/dialects'
import { conformanceDeterminism } from '../../../test/conformance'
import { CODE_LENGTH } from '../../checksum'

conformanceDeterminism(computeC64Proofreader2, CODE_LENGTH)

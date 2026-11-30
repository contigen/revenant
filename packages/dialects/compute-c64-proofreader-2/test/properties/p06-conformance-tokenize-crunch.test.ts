// Feature: checksum-engine, Property 6: Conformance — tokenize equals crunch.
// For all MVP_Charset program text, `plugin.tokenize(text)` is byte-for-byte
// equal to the Core_Package `crunch(text)`.
//
// **Validates: Requirements 2.4, 9.5, 9.6**
// - 2.4: the Proofreader_Dialect's `tokenize` delegates to core's `crunch`.
// - 9.5: the property comes from the generic conformance suite
//   (`packages/dialects/test/conformance.ts`).
// - 9.6: this file runs that suite against the Proofreader_Dialect.
//
// The generated text is Revenant's own random MVP_Charset text; no listing
// text is embedded.
import { computeC64Proofreader2 } from '@revenant/dialects'
import { conformanceTokenizeCrunch } from '../../../test/conformance'

/** Code_Length of the Proofreader_Dialect: two letters per line. */
const CODE_LENGTH = 2

conformanceTokenizeCrunch(computeC64Proofreader2, CODE_LENGTH)

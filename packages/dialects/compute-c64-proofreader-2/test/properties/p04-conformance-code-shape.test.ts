// Feature: checksum-engine, Property 4: Conformance — code shape. For all
// generated lines, `plugin.checksum(lineNo, text)` returns a string of
// exactly `codeLength` characters, every one of which is a member of
// `plugin.codeAlphabet`.
//
// **Validates: Requirements 2.2, 2.5, 9.5, 9.6**
//
// The property body lives in the generic conformance suite
// (`packages/dialects/test/conformance.ts`) so a future dialect re-uses it
// with its own plugin and code length. This file instantiates it for the
// COMPUTE! Proofreader dialect. The code length is the literal 2 rather than
// the dialect's own `CODE_LENGTH` constant, so the test checks the
// two-letter code shape independently of the implementation.

import { computeC64Proofreader2 } from '@revenant/dialects'
import { conformanceCodeShape } from '../../../test/conformance'

conformanceCodeShape(computeC64Proofreader2, 2)

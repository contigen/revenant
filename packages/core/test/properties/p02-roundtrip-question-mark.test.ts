// Feature: basic-core, Property 2: `?`→PRINT round trip
//
// For all printLine inputs, detokenize(crunch(line)) equals line with every
// `?` replaced by `PRINT` and all other characters unchanged and in order.
//
// **Validates: Requirements 10.2, 10.5**
// - 10.2: a line with `?` outside Quoted_Text, DATA_Tail and REM_Tail
//   detokenizes to the original with each such `?` replaced by `PRINT` and
//   every other character unchanged and in order.
// - 10.5: ≥1000 generated lines of 0–80 MVP_Charset characters built from
//   keyword texts (excluding Pi_Text) and single characters, with no `"` and
//   no `DATA`/`REM` substring (the `printLine` generator).
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { detokenize } from '../../src/detokenize'
import { crunch } from '../../src/tokenize'
import { printLine } from '../arbitraries'

describe('Property 2: `?`→PRINT round trip', () => {
  it('detokenize(crunch(line)) is line with every `?` replaced by PRINT', () => {
    fc.assert(
      fc.property(printLine, line => {
        expect(detokenize(crunch(line))).toBe(line.replaceAll('?', 'PRINT'))
      }),
      { numRuns: 1000 },
    )
  })
})

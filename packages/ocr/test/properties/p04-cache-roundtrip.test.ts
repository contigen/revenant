// Feature: ocr-adapters, Property 4: Cache entry round trip
//
// For any valid Cache_Entry (generated identity, options, image facts,
// provenance and a page satisfying the contract),
// `parseCacheEntry(serializeCacheEntry(e))` deep-equals `e`, and for the
// serialised text `s = serializeCacheEntry(e)`,
// `serializeCacheEntry(parseCacheEntry(s)) === s`.
//
// **Validates: Requirements 9.2, 9.3, 15.4**
// - 9.2: object keys are written in sorted order, so the text is canonical.
// - 9.3: the entry is written as two-space-indented JSON ending in exactly
//   one line break, and parsing it gives back the same entry.
// - 15.4: the property itself.
//
// The sorted-key layout is checked against `referenceJson`, a short
// independent writer in this file, not against `canonicalJson` itself.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseCacheEntry, serializeCacheEntry } from '../../src/cache.ts'
import { cacheEntry } from '../arbitraries.ts'
const NUM_RUNS = 300
/**
 * JSON with two-space indentation and every object's keys in UTF-16 order,
 * for values made only of plain objects, arrays, strings, finite numbers,
 * booleans and `null` (no `undefined` values, which the generators never
 * produce).
 */
function referenceJson(v: unknown, pad = ''): string {
  const inner = pad + '  '
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]'
    const items = v.map(x => inner + referenceJson(x, inner))
    return `[\n${items.join(',\n')}\n${pad}]`
  }
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v).sort()
    if (keys.length === 0) return '{}'
    const record = v as Record<string, unknown>
    const items = keys.map(
      k => `${inner}${JSON.stringify(k)}: ${referenceJson(record[k], inner)}`,
    )
    return `{\n${items.join(',\n')}\n${pad}}`
  }
  return JSON.stringify(v)
}
describe('Property 4: cache entry round trip', () => {
  it('parse(serialize(e)) equals e, and serialising again gives the same text', () => {
    fc.assert(
      fc.property(cacheEntry, e => {
        const s = serializeCacheEntry(e)
        // Req 9.3: parsing gives back the same entry.
        const parsed = parseCacheEntry(s)
        expect(parsed).toStrictEqual(e)
        // Req 9.2, 9.3: the text is canonical, so a second round trip is stable.
        expect(serializeCacheEntry(parsed)).toBe(s)
      }),
      { numRuns: NUM_RUNS },
    )
  })
  it('writes valid JSON with sorted keys, two-space indentation and exactly one final line break', () => {
    fc.assert(
      fc.property(cacheEntry, e => {
        const s = serializeCacheEntry(e)
        // Req 9.3: exactly one trailing line break.
        expect(s.endsWith('\n')).toBe(true)
        expect(s.endsWith('\n\n')).toBe(false)
        // Valid JSON holding the same value.
        expect(JSON.parse(s)).toStrictEqual(e)
        // Req 9.2: keys sorted at every level, laid out with two spaces.
        expect(s).toBe(referenceJson(e) + '\n')
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

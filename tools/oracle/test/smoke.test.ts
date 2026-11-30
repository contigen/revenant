import { crunch } from '@revenant/core'
import { describe, expect, it } from 'vitest'
import * as oracle from '../src/index'
describe('@revenant/oracle wiring smoke test', () => {
  it('loads the package barrel', () => {
    expect(typeof oracle).toBe('object')
  })
  it('resolves @revenant/core through the workspace dependency', () => {
    // 0x99 is the BASIC V2 token for PRINT.
    expect(Array.from(crunch('PRINT'))).toEqual([0x99])
  })
})

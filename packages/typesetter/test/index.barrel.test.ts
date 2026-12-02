/**
 * Runtime checks on the `@revenant/typesetter` barrel (Req 1.1, 2.2): every
 * public function, class and constant is re-exported.
 */
import { describe, expect, it } from 'vitest'
import * as typesetter from '../src/index.ts'

describe('index barrel', () => {
  it('re-exports the public functions and classes', () => {
    const callables = [
      'parseProgram',
      'formatProgram',
      'isListingCanonical',
      'typedLine',
      'TypesetInputError',
      'layout',
      'pageText',
      'TypesetOptionsError',
      'LayoutSelfCheckError',
      'renderHtml',
      'renderPdf',
      'buildTruth',
      'renderTruth',
    ] as const
    for (const name of callables) {
      expect(typeof typesetter[name], name).toBe('function')
    }
  })

  it('re-exports the public constants', () => {
    expect(typesetter.TYPED_LIMIT).toBe(79)
    expect(typesetter.PROGRAM_COLUMN).toBe(79)
    expect(typesetter.CODE_GAP).toBe(6)
    expect(typesetter.ROWS_PER_PAGE).toBe(40)
  })

  it('exports error classes that extend Error', () => {
    for (const ErrorClass of [
      typesetter.TypesetInputError,
      typesetter.TypesetOptionsError,
      typesetter.LayoutSelfCheckError,
    ]) {
      expect(ErrorClass.prototype).toBeInstanceOf(Error)
    }
  })
})

// Feature: basic-core, Property 7: Detokenizer totality
//
// For all Uint8Array inputs (arbitrary bytes $00-$FF, length 0-255),
// detokenize returns a string and never throws; it stops at the first $00
// and renders bytes $CC-$FE (outside quotes) and $80-$FE (inside quotes) as
// {$XX} placeholders.
//
// **Validates: Requirements 4.6, 4.7**
// - 4.6: $80-$FE inside quoted text and $CC-$FE outside quoted text become
//        Placeholder_Notation {$XX}, with no error, and conversion continues.
// - 4.7: conversion stops at the first $00 and returns only the text for the
//        bytes before it.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { detokenize } from '../../src/detokenize'
import { PI_TEXT, TOKEN_TABLE } from '../../src/tokens'

const RUNS = { numRuns: 300 }

/** Keyword text by byte, built from the token table only. */
const KEYWORDS: ReadonlyMap<number, string> = new Map(
  TOKEN_TABLE.map(e => [e.byte, e.text]),
)

const HEX = '0123456789ABCDEF'

/** Independent `{$XX}` formatter (two uppercase hex digits). */
function refPlaceholder(byte: number): string {
  return `{$${HEX[byte >> 4]}${HEX[byte & 0x0f]}}`
}

/**
 * Independent per-byte reference for the detokenizer. Returns the text of
 * each byte before the first $00, in order.
 */
function referenceSegments(body: Uint8Array): string[] {
  const out: string[] = []
  let quoted = false
  for (let i = 0; i < body.length; i++) {
    const b = body[i]!
    if (b === 0x00) break
    if (b === 0xff) {
      out.push(PI_TEXT)
    } else if (b <= 0x7f) {
      out.push(String.fromCharCode(b))
      if (b === 0x22) quoted = !quoted
    } else if (quoted) {
      out.push(refPlaceholder(b))
    } else if (b <= 0xcb) {
      out.push(KEYWORDS.get(b)!)
    } else {
      out.push(refPlaceholder(b))
    }
  }
  return out
}

/** Uniform bytes over $00-$FF. */
const anyBody = fc.uint8Array({ maxLength: 255 })

/**
 * Bytes biased toward quotes, $00, and the placeholder ranges, so that
 * quoted high bytes and early terminators occur often.
 */
const biasedByte = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0x01, max: 0xff }) },
  { weight: 2, arbitrary: fc.constant(0x22) },
  { weight: 2, arbitrary: fc.integer({ min: 0x80, max: 0xfe }) },
  { weight: 2, arbitrary: fc.integer({ min: 0xcc, max: 0xfe }) },
  { weight: 1, arbitrary: fc.constant(0x00) },
)
const biasedBody = fc
  .array(biasedByte, { maxLength: 255 })
  .map(a => Uint8Array.from(a))

const body = fc.oneof(anyBody, biasedBody)

describe('Property 7: Detokenizer totality', () => {
  it('never throws and matches the per-byte reference', () => {
    fc.assert(
      fc.property(body, bytes => {
        let text: unknown
        expect(() => {
          text = detokenize(bytes)
        }).not.toThrow()
        expect(typeof text).toBe('string')
        expect(text).toBe(referenceSegments(bytes).join(''))
      }),
      RUNS,
    )
  })

  it('stops at the first $00 regardless of the bytes after it', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0x01, max: 0xff }), { maxLength: 127 }),
        fc.uint8Array({ maxLength: 127 }),
        (before, after) => {
          const prefix = Uint8Array.from(before)
          const full = Uint8Array.from([...before, 0x00, ...after])
          expect(detokenize(full)).toBe(detokenize(prefix))
          expect(detokenize(full)).toBe(referenceSegments(prefix).join(''))
        },
      ),
      RUNS,
    )
  })

  it('renders $80-$FE inside quotes and $CC-$FE outside quotes as {$XX}', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0x80, max: 0xfe }),
        fc.integer({ min: 0xcc, max: 0xfe }),
        (inside, outside) => {
          const bytes = Uint8Array.from([0x22, inside, 0x22, outside])
          expect(detokenize(bytes)).toBe(
            `"${refPlaceholder(inside)}"${refPlaceholder(outside)}`,
          )
        },
      ),
      RUNS,
    )
  })
})

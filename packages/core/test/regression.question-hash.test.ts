/**
 * Regression case for Req 10.4.
 *
 * Byte-level idempotence (crunch → detokenize → crunch yields the same bytes)
 * does not hold for lines with a crunched `?`. `?` becomes `$99` (PRINT) and
 * the following `#` stays a separate byte, but the detokenized text `PRINT#`
 * matches the longer `PRINT#` keyword (`$98`) on re-tokenizing.
 */
import { describe, expect, it } from 'vitest';
import { detokenize } from '../src/detokenize';
import { crunch } from '../src/tokenize';

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

describe('?#1 regression (Req 10.4)', () => {
  it('crunches ?#1 to PRINT, #, 1', () => {
    expect(crunch('?#1')).toEqual(bytes(0x99, 0x23, 0x31));
  });

  it('detokenizes the ?#1 bytes to PRINT#1', () => {
    expect(detokenize(crunch('?#1'))).toBe('PRINT#1');
  });

  it('re-crunches PRINT#1 to $98 $31, which differs from the ?#1 bytes', () => {
    const first = crunch('?#1');
    const second = crunch(detokenize(first));
    expect(second).toEqual(bytes(0x98, 0x31));
    expect(second).not.toEqual(first);
  });
});

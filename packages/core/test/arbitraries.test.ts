/**
 * Sanity checks for the shared fast-check arbitraries (Req 10.5, 11.1).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PI_TEXT, TOKEN_TABLE } from '../src/tokens';
import {
  MAX_LINE_LENGTH,
  keywordText,
  mvpChar,
  mvpString,
  printLine,
  prgLines,
  safeLine,
} from './arbitraries';

const RUNS = { numRuns: 100 };

function isMvp(s: string): boolean {
  for (const c of s) {
    const cp = c.codePointAt(0)!;
    if (cp < 0x20 || cp > 0x5f) return false;
  }
  return true;
}

/** True when every `?` in `line` lies between an opening and closing (or end-of-line) `"`. */
function questionMarksOnlyInQuotes(line: string): boolean {
  let inQuote = false;
  for (const c of line) {
    if (c === '"') inQuote = !inQuote;
    else if (c === '?' && !inQuote) return false;
  }
  return true;
}

describe('shared arbitraries', () => {
  it('mvpChar is a single character in $20–$5F', () => {
    fc.assert(
      fc.property(mvpChar, (c) => {
        expect(c).toHaveLength(1);
        expect(isMvp(c)).toBe(true);
      }),
      RUNS,
    );
  });

  it('mvpString is 0–80 MVP_Charset characters', () => {
    fc.assert(
      fc.property(mvpString, (s) => {
        expect(s.length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
        expect(isMvp(s)).toBe(true);
      }),
      RUNS,
    );
  });

  it('keywordText is a Token_Table spelling and never PI_TEXT', () => {
    const spellings = new Set(TOKEN_TABLE.map((e) => e.text));
    fc.assert(
      fc.property(keywordText, (k) => {
        expect(spellings.has(k)).toBe(true);
        expect(k).not.toBe(PI_TEXT);
      }),
      RUNS,
    );
  });

  it('safeLine is 0–80 MVP_Charset characters with `?` only inside quotes', () => {
    fc.assert(
      fc.property(safeLine, (line) => {
        expect(line.length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
        expect(isMvp(line)).toBe(true);
        expect(questionMarksOnlyInQuotes(line)).toBe(true);
      }),
      RUNS,
    );
  });

  it('printLine is 0–80 MVP_Charset characters with no `"`, DATA or REM', () => {
    fc.assert(
      fc.property(printLine, (line) => {
        expect(line.length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
        expect(isMvp(line)).toBe(true);
        expect(line).not.toContain('"');
        expect(line).not.toMatch(/DATA|REM/);
      }),
      RUNS,
    );
  });

  it('prgLines has 0–100 strictly increasing lines in 0–63999 with $01–$FF bodies of 0–255 bytes', () => {
    fc.assert(
      fc.property(prgLines, (lines) => {
        expect(lines.length).toBeLessThanOrEqual(100);
        lines.forEach((l, i) => {
          expect(Number.isInteger(l.lineNo)).toBe(true);
          expect(l.lineNo).toBeGreaterThanOrEqual(0);
          expect(l.lineNo).toBeLessThanOrEqual(63999);
          if (i > 0) expect(l.lineNo).toBeGreaterThan(lines[i - 1]!.lineNo);
          expect(l.body).toBeInstanceOf(Uint8Array);
          expect(l.body.length).toBeLessThanOrEqual(255);
          expect(l.body.includes(0)).toBe(false);
        });
      }),
      RUNS,
    );
  });
});

/**
 * Compile-time contract tests for the shared domain types (Requirement 1).
 *
 * The `expectTypeOf` assertions pin each field's type. Each `@ts-expect-error`
 * line must produce a type error under strict mode; if one stops erroring,
 * `pnpm typecheck` fails with "Unused '@ts-expect-error' directive", which is
 * the check for Requirement 1.7. Keep every assigned object literal on the
 * line directly after its directive so the error lands on that line.
 */
import { describe, expectTypeOf, it } from 'vitest';
import type {
  Candidate,
  DialectPlugin,
  LinearChecksum,
  LineResult,
  LineStatus,
  ListingLine,
} from '../src/types';

const line: ListingLine = { lineNo: 10, text: 'PRINT"HI"', code: 'AB' };
const candidate: Candidate = { lineNo: 10, text: 'PRINT"HI"', code: 'AB', edits: 0, lintOk: true };
const plugin: DialectPlugin = {
  id: 'c64-v2',
  codeAlphabet: 'ABCDEFGHIJKLMNOP',
  confusionSets: { O: ['0'] },
  parseListingLine: () => null,
  checksum: () => 'AA',
  tokenize: () => new Uint8Array(),
  emulatorProfile: 'c64',
};

describe('ListingLine contract', () => {
  it('has exactly the required fields lineNo, text, code and optional confidence', () => {
    expectTypeOf<ListingLine>().toEqualTypeOf<{
      lineNo: number;
      text: string;
      code: string;
      confidence?: number[];
    }>();
    expectTypeOf<ListingLine['lineNo']>().toEqualTypeOf<number>();
    expectTypeOf<ListingLine['text']>().toEqualTypeOf<string>();
    expectTypeOf<ListingLine['code']>().toEqualTypeOf<string>();
    expectTypeOf<ListingLine['confidence']>().toEqualTypeOf<number[] | undefined>();
  });

  it('rejects a missing required field and a wrongly typed field', () => {
    // @ts-expect-error required `code` is missing
    const missing: ListingLine = { lineNo: 10, text: 'PRINT' };
    // @ts-expect-error `lineNo` must be a number
    const wrong: ListingLine = { lineNo: '10', text: 'PRINT', code: 'AB' };
    // @ts-expect-error `confidence` must be an array of numbers
    const wrongOptional: ListingLine = { lineNo: 10, text: 'P', code: 'AB', confidence: ['1'] };
    void [missing, wrong, wrongOptional];
  });
});

describe('Candidate contract', () => {
  it('has exactly the required fields lineNo, text, code, edits and lintOk', () => {
    expectTypeOf<Candidate>().toEqualTypeOf<{
      lineNo: number;
      text: string;
      code: string;
      edits: number;
      lintOk: boolean;
    }>();
    expectTypeOf<Candidate['edits']>().toEqualTypeOf<number>();
    expectTypeOf<Candidate['lintOk']>().toEqualTypeOf<boolean>();
  });

  it('rejects a missing required field and a wrongly typed field', () => {
    // @ts-expect-error required `lintOk` is missing
    const missing: Candidate = { lineNo: 10, text: 'PRINT', code: 'AB', edits: 0 };
    // @ts-expect-error `lintOk` must be a boolean
    const wrong: Candidate = { lineNo: 10, text: 'PRINT', code: 'AB', edits: 0, lintOk: 'yes' };
    void [missing, wrong];
  });
});

describe('LineStatus contract', () => {
  it('is exactly the union VERIFIED | AMBIGUOUS | UNRESOLVED', () => {
    expectTypeOf<LineStatus>().toEqualTypeOf<'VERIFIED' | 'AMBIGUOUS' | 'UNRESOLVED'>();
  });

  it('rejects any other string', () => {
    // @ts-expect-error 'DONE' is not a LineStatus
    const done: LineStatus = 'DONE';
    void done;
  });
});

describe('LineResult contract', () => {
  it('has exactly the required fields source, status, candidates and optional chosen', () => {
    expectTypeOf<LineResult>().toEqualTypeOf<{
      source: ListingLine;
      status: LineStatus;
      candidates: Candidate[];
      chosen?: Candidate;
    }>();
    expectTypeOf<LineResult['source']>().toEqualTypeOf<ListingLine>();
    expectTypeOf<LineResult['status']>().toEqualTypeOf<LineStatus>();
    expectTypeOf<LineResult['candidates']>().toEqualTypeOf<Candidate[]>();
    expectTypeOf<LineResult['chosen']>().toEqualTypeOf<Candidate | undefined>();
  });

  it('accepts an empty candidates array', () => {
    const empty: LineResult = { source: line, status: 'UNRESOLVED', candidates: [] };
    expectTypeOf(empty).toEqualTypeOf<LineResult>();
  });

  it('rejects a missing required field and a wrongly typed field', () => {
    // @ts-expect-error required `candidates` is missing
    const missing: LineResult = { source: line, status: 'VERIFIED' };
    // @ts-expect-error `status` must be a LineStatus
    const wrong: LineResult = { source: line, status: 'DONE', candidates: [candidate] };
    void [missing, wrong];
  });
});

describe('DialectPlugin contract', () => {
  it('has exactly the required members with the specified types', () => {
    expectTypeOf<DialectPlugin>().toEqualTypeOf<{
      id: string;
      codeAlphabet: string;
      confusionSets: Record<string, string[]>;
      parseListingLine: (raw: string) => ListingLine | null;
      checksum: (lineNo: number, text: string) => string;
      tokenize: (text: string) => Uint8Array;
      emulatorProfile: 'c64';
      linearChecksum?: LinearChecksum;
    }>();
    expectTypeOf<DialectPlugin['linearChecksum']>().toEqualTypeOf<LinearChecksum | undefined>();
    expectTypeOf<DialectPlugin['parseListingLine']>().parameters.toEqualTypeOf<[string]>();
    expectTypeOf<DialectPlugin['parseListingLine']>().returns.toEqualTypeOf<ListingLine | null>();
    expectTypeOf<DialectPlugin['checksum']>().parameters.toEqualTypeOf<[number, string]>();
    expectTypeOf<DialectPlugin['checksum']>().returns.toEqualTypeOf<string>();
    expectTypeOf<DialectPlugin['tokenize']>().returns.toEqualTypeOf<Uint8Array>();
    expectTypeOf<DialectPlugin['emulatorProfile']>().toEqualTypeOf<'c64'>();
  });

  it('rejects a missing required member and a wrongly typed member', () => {
    const { tokenize: _tokenize, ...withoutTokenize } = plugin;
    // @ts-expect-error required `tokenize` is missing
    const missing: DialectPlugin = withoutTokenize;
    // @ts-expect-error `emulatorProfile` must be the literal 'c64'
    const wrong: DialectPlugin = { ...plugin, emulatorProfile: 'vic20' };
    // @ts-expect-error `tokenize` must return a Uint8Array
    const wrongReturn: DialectPlugin = { ...plugin, tokenize: () => [0x99] };
    void [_tokenize, missing, wrong, wrongReturn];
  });

  it('accepts a plugin without linearChecksum and rejects an incomplete one', () => {
    expectTypeOf(plugin).toEqualTypeOf<DialectPlugin>();
    // @ts-expect-error `linearChecksum` must be a complete LinearChecksum
    const wrongLinear: DialectPlugin = { ...plugin, linearChecksum: { modulus: 65536 } };
    void wrongLinear;
  });
});

describe('LinearChecksum contract (repair-loop Req 8.1)', () => {
  it('has exactly modulus, structural, analyse and codeOf with the specified types', () => {
    expectTypeOf<LinearChecksum>().toEqualTypeOf<{
      readonly modulus: number;
      readonly structural: string;
      analyse: (lineNo: number, text: string) => { total: number; weights: readonly number[] };
      codeOf: (total: number) => string;
    }>();
    expectTypeOf<LinearChecksum['analyse']>().parameters.toEqualTypeOf<[number, string]>();
    expectTypeOf<LinearChecksum['analyse']>().returns.toEqualTypeOf<{
      total: number;
      weights: readonly number[];
    }>();
    expectTypeOf<LinearChecksum['codeOf']>().parameters.toEqualTypeOf<[number]>();
    expectTypeOf<LinearChecksum['codeOf']>().returns.toEqualTypeOf<string>();
  });

  it('rejects a missing member and a wrongly typed member', () => {
    const linear: LinearChecksum = {
      modulus: 65536,
      structural: ' "',
      analyse: () => ({ total: 0, weights: [] }),
      codeOf: () => 'AA',
    };
    const { codeOf: _codeOf, ...withoutCodeOf } = linear;
    // @ts-expect-error required `codeOf` is missing
    const missing: LinearChecksum = withoutCodeOf;
    // @ts-expect-error `modulus` must be a number
    const wrong: LinearChecksum = { ...linear, modulus: '65536' };
    void [_codeOf, missing, wrong];
  });
});

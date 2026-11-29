import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

describe('test tooling smoke test', () => {
  it('runs a fast-check property under Vitest', () => {
    let runs = 0;
    fc.assert(
      fc.property(fc.integer(), (n) => {
        runs++;
        return n === n;
      }),
    );
    expect(runs).toBeGreaterThan(0);
  });
});

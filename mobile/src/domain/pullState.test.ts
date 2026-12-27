import { describe, expect, expectTypeOf, it } from 'vitest';
import type { SdRequest } from '@/api/schema';
import { PULL_STATUS } from './meta';

// The five contract states in packages/contract/src/sd.ts. The type assertions below fail when
// the generated contract changes either way: a new state makes `shown` incomplete, a removed one
// makes `expected` carry a key the contract no longer has.
const expected = { queued: true, waiting: true, running: true, done: true, failed: true } as const;
type ContractState = SdRequest['status'];
type ExpectedState = keyof typeof expected;

const shown: Record<ContractState, true> = expected;
const expectedFromContract: Record<ExpectedState, true> = shown;

describe('SD pull states', () => {
  it('covers exactly the contract status union', () => {
    expectTypeOf<ContractState>().toEqualTypeOf<ExpectedState>();
    expect(expectedFromContract).toEqual(expected);
    expect(Object.keys(PULL_STATUS).sort()).toEqual(Object.keys(expected).sort());
  });

  it('gives each state its own label and icon', () => {
    const states = Object.keys(expected) as ContractState[];
    const labels = states.map((state) => PULL_STATUS[state].label);
    expect(new Set(labels).size).toBe(states.length);
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(states.every((state) => Boolean(PULL_STATUS[state].icon))).toBe(true);
  });
});

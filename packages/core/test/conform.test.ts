import { conform } from '@three-studio/core';
import { describe, expect, it } from 'vitest';

/*
 * `conform`, which keeps each value of a stored shape where it fits the model
 * and the model's where it does not: what a played value is read through
 * where no decoder refuses it — a physics material tuned while the game runs.
 */

describe('conform, on its own', () => {
  it('recurses into a nested shape', () => {
    const model = { a: 1, deep: { b: 'x', c: true } };
    expect(conform({ a: 2, deep: { b: 9, c: false } }, model)).toEqual({
      a: 2,
      deep: { b: 'x', c: false },
    });
  });

  it('replaces a nested value that is not an object', () => {
    expect(conform({ deep: 'flat' }, { deep: { b: 'x' } })).toEqual({ deep: { b: 'x' } });
  });
});

import { takeOut } from '@three-studio/core';
import { describe, expect, it } from 'vitest';

/* Few items leave one by one and many in one walk: which way must not show. */
describe('taking items out of a list', () => {
  const list = (): number[] => Array.from({ length: 200 }, (_, index) => index);

  it('leaves the others in their order, whether few leave or many', () => {
    for (const count of [0, 1, 16, 17, 100, 200]) {
      const gone = list().filter((item) => item >= 200 - count).reverse();
      const kept = list();
      takeOut(kept, gone);
      expect(kept, `${count} gone`).toEqual(list().slice(0, 200 - count));
    }
  });

  it('takes the first mention of each, and passes over what the list does not hold', () => {
    for (const others of [[], Array.from({ length: 20 }, (_, index) => 100 + index)]) {
      const kept = [1, 2, 3, 1];
      takeOut(kept, [1, 9, ...others]);
      expect(kept).toEqual([2, 3, 1]);
    }
  });
});

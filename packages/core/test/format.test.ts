import { formatBytes, formatCount } from '@three-studio/core';
import { describe, expect, it } from 'vitest';

describe('a size', () => {
  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1_000, '1.0 kB'],
    [12_345, '12 kB'],
    [999_999, '1.0 MB'],
    [1_500_000, '1.5 MB'],
    [5_900_000, '5.9 MB'],
    [180 * 1024 * 1024, '189 MB'],
    [1_250_000_000, '1.3 GB'],
    [5_000_000_000_000, '5000 GB'],
  ])('of %i bytes reads %s, in thousands, as a file manager does', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe('a count', () => {
  it.each([
    [0, '0'],
    [999, '999'],
    [1_000, '1k'],
    [48_213, '48.2k'],
    [85_210, '85.2k'],
    [123_456, '123k'],
    [999_999, '1M'],
    [1_250_000, '1.25M'],
    [2_000_000, '2M'],
  ])('%i reads %s', (count, text) => {
    expect(formatCount(count)).toBe(text);
  });
});

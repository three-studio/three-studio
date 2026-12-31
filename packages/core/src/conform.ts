/*
 * What a value that came from elsewhere is, before anything is read of it.
 *
 * A leaf: it imports nothing, so any module may read its data through it.
 */

/** An object that is neither `null` nor an array: what a record that arrived from elsewhere has to be. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Numbers that can be written and read back. `NaN` serialises as `null`. */
export function isUsableNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

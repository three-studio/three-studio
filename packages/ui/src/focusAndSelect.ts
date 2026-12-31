/**
 * Gives a field the keyboard with its text selected, so that typing replaces
 * the name it proposes: what a field that appears already filled in is given.
 *
 * Handed over as a `ref` as it is, never from inside an arrow function: React
 * calls a `ref` again whenever it is another function than the last render's,
 * and the text would be selected anew under each letter typed. `preventScroll`,
 * which `autoFocus` has no word for: focusing an element scrolls every ancestor
 * to reveal it, and that once moved the whole shell out of view.
 */
export function focusAndSelect(field: HTMLInputElement | null): void {
  field?.focus({ preventScroll: true });
  field?.select();
}

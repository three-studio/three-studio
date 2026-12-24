/**
 * So many are taken out one by one. A walk reads every item it keeps: to take
 * one out of ten thousand it takes ten times what `indexOf` does, which compares
 * pointers, and a game destroys a bullet more often than a level.
 */
const FEW = 16;

/**
 * Takes the first mention of each item of `gone` out of `list`, in place: many
 * in a single walk, where one by one the list was walked for each, and ten
 * thousand entities destroyed at once took a third of a second.
 */
export function takeOut<Item>(list: Item[], gone: readonly Item[]): void {
  if (gone.length <= FEW) {
    for (const item of gone) {
      const at = list.indexOf(item);
      if (at >= 0) list.splice(at, 1);
    }
    return;
  }
  const leaving = new Set(gone);
  let kept = 0;
  for (const item of list) {
    if (leaving.delete(item)) continue;
    list[kept] = item;
    kept += 1;
  }
  list.length = kept;
}

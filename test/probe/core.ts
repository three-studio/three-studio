import { combineDisposables, defineSetting, fixedId, type CoreRegistries, type Disposable } from '@three-studio/core';

/*
 * The probe's core part, as a module writes it — against core's entry point
 * alone —: two settings of its own, in a category of its own, which the
 * kernel reads, writes and shows without naming either. `test/probe.test.ts`
 * checks each.
 */

export const PROBE_CATEGORY = fixedId('settingsCategory', 'probe');

/** A number the view draws with a derived row, from its field alone. */
export const probeLevel = defineSetting({
  id: fixedId('setting', 'probe.level'),
  scope: 'project',
  category: PROBE_CATEGORY,
  field: { type: 'number', label: 'Level', default: 3, min: 0, max: 10, step: 1 },
});

/** A list, which has no derived row: the probe's editor part draws it — and throws on purpose. */
export const probeMarks = defineSetting({
  id: fixedId('setting', 'probe.marks'),
  scope: 'project',
  category: PROBE_CATEGORY,
  field: { type: 'list', label: 'Marks', item: { type: 'string', label: 'Mark', default: '' }, default: [] },
});

export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([registries.settings.register(probeLevel), registries.settings.register(probeMarks)]);
}

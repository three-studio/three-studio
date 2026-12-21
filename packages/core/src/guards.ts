import { createMaterial, materialFields, type MaterialDef } from './scene/material';
import { conform } from './conform';

/*
 * What the renderer sends, made safe before it reaches the disk.
 *
 * TypeScript is gone at run time, so a typed parameter on an IPC handler
 * promises nothing: whatever is in the renderer — a project file's
 * own script, an imported module, a mistake — can send any object at all, and
 * until now it was spread straight into `project.json`. The same held for asset
 * sidecars, material files and layout preferences.
 *
 * The rule is the repo's own: **defend at the boundary, not at every read
 * site.** One check where the value arrives, so that everything downstream can
 * go on assuming the shape it is declared with.
 *
 * By hand and in `core`, because `core` may not take a dependency — the
 * architecture test says so — and because a schema library would be a second
 * declaration of types this package already declares. The model *is* the
 * schema: every one of these values has a factory, and a factory is a complete,
 * correct example of its own type that cannot fall out of step with it.
 */

/** A material, written to a `.material.json` and read by every mesh linked to it. */
export function conformMaterial(value: unknown): MaterialDef {
  const model = createMaterial();
  const kept = conform(value, model);
  const given = (typeof value === 'object' && value !== null ? value : {}) as Partial<MaterialDef>;
  return {
    ...kept,
    // One of the field's own options, read off the schema the decoder reads.
    side: materialFields.side.options.find((option) => option.value === given.side)?.value ?? model.side,
    wrap: materialFields.wrap.options.find((option) => option.value === given.wrap)?.value ?? model.wrap,
  };
}

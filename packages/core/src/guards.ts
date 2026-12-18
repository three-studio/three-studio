import { createMaterial, materialFields, type MaterialDef } from './scene/material';
import { defaultSettings } from './assets/import';
import type { AssetKind, AssetSettings } from './assets/schema';
import { conform } from './conform';
import type { CoreRegistries } from './registries';

/*
 * What the renderer sends, made safe before it reaches the disk.
 *
 * TypeScript is gone at run time, so `patch: Partial<ProjectSettings>` on an
 * IPC handler promises nothing: whatever is in the renderer — a project file's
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

/*
 * The four values that cross from the renderer and land in a file. Each is a
 * one-liner over `conform` and `conformPatch` and a factory that already
 * existed; what each one is *for* is the sentence beside it.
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

/**
 * An asset's import settings, written to its sidecar.
 *
 * The model comes from the importer that claims the file, which is the same
 * factory a fresh import fills from — so a field added to a format's settings
 * is defended here the day it exists, without this being told.
 */
export function conformAssetSettings(
  registries: CoreRegistries,
  value: unknown,
  kind: AssetKind,
  fileName: string,
): AssetSettings {
  const model = defaultSettings(registries, kind, fileName);
  // The discriminant is the caller's, never the payload's, and `conform` alone
  // would let it through: `'model'` is a string exactly as `'texture'` is. A
  // `.png` whose sidecar said `model` would be built as a mesh on the next
  // load, from the model importer's defaults.
  //
  // The other unions in these settings — a texture's colour space and wrap, a
  // model's up axis — are **not** checked against their members, because they
  // have no list to check against: they are written as `field.enum` options on
  // their importer rather than as a record. A wrong one lands in the sidecar
  // and reads as its default at load; it is a gap, not a hole, and closing it
  // means giving those unions the same treatment `MaterialSide` has.
  return { ...conform(value, model), kind: model.kind } as AssetSettings;
}


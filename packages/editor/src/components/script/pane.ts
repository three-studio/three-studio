import { assetChoices, specFor } from '../../inspector/declaredFields';
import { extendPane } from '../../inspector/fields';
import { scriptsService } from '../../services/scripts';

/**
 * A script's pane is derived from its fields: its script, as an asset slot.
 * What it adds is the properties that script declares, one row each.
 *
 * Rows the type alone cannot know: they are whatever the script's source says
 * today, so the *list* changes rather than which of a fixed list is visible.
 *
 * This is the feature that makes scripting usable by anyone but its author: a
 * value declared in the script becomes an editable field, saved per instance
 * with the scene. Unity's `[SerializeField]` and Unreal's `UPROPERTY` exist for
 * exactly this, and both engines would be unusable without it.
 */
export const pane = extendPane('script', {
  drawers: {
    props: (_row, script, services) =>
      script.assetId === null
        ? []
        : Object.entries(scriptsService.of(services).propertiesFor(script.assetId)).map(([key, def]) => {
            const spec = specFor({ ...def, key }, ['props', key]);
            // The project's assets of the kind it names, read when the pane is
            // built, as every dropdown of what exists is.
            return def.type === 'asset'
              ? { ...spec, optionsProvider: () => assetChoices(services.assets.store.getState().manifest.assets, def.kind) }
              : spec;
          }),
  },
  // Another script is another list, and so is the same script rebuilt: the
  // rows are derived once per key, and a recompile can change which properties
  // it declares without changing the script it is.
  paneKey: (script, services) =>
    script.assetId === null ? '' : `${script.assetId}@${scriptsService.of(services).store.getState().revision}`,
});

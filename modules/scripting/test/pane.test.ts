import { fixedId } from '@three-studio/core';
import { Behaviour, type ScriptProperties } from '@three-studio/runtime';
import { scriptType } from '@three-studio/scripting/core';
import { ScriptBundle } from '@three-studio/scripting/runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { panesIn } from '../../../packages/editor/test/panes';
import { seed, testServices } from '../../../packages/editor/test/services';
import { scriptsService } from '../src/editor/service';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });
const { rows, shown, row } = panesIn(registries, services);

describe('the pane of a script', () => {
  const DOOR = fixedId('asset', 'door-script');
  const door = { ...scriptType.create(), assetId: DOOR };

  /** What a build leaves in the scripts' state: the door script, declaring `properties`. */
  const built = (properties: ScriptProperties): void => {
    class Door extends Behaviour {
      static override properties = properties;
    }
    const scripts = scriptsService.of(services);
    seed(scripts.store, { bundle: new ScriptBundle(new Map([[DOOR, Door]])), revision: scripts.store.getState().revision + 1 });
  };
  afterEach(() => seed(scriptsService.of(services).store, { bundle: null }));

  it('is its script, as an asset slot, then a row per property the script declares', () => {
    expect(rows(scriptType.create())).toEqual([{ params: { view: 'asset', assetKind: 'script' }, path: ['assetId'], label: 'Script' }]);

    built({ speed: { type: 'number', min: 0 } });
    expect(row(door, 'props.speed')).toMatchObject({ path: ['props', 'speed'], label: 'speed', type: 'number', min: 0 });
  });

  it('follows the script rebuilt, though the script is the same one', () => {
    built({ speed: { type: 'number', min: 0 } });
    expect(shown(door)).toEqual(['Script', 'speed']);

    built({ speed: { type: 'number', min: 0 }, open: { type: 'boolean', label: 'Open' } });
    expect(shown(door)).toEqual(['Script', 'speed', 'Open']);
  });
});

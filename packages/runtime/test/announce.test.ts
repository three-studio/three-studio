import { describe, expect, it } from 'vitest';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { Game } from '../src/game/Game';
import { announcePlayer } from '../src/game/announce';
import { settingsWith } from '../../core/test/fixtures';
import { StudioTime } from '../src/time/StudioTime';
import { sampledRegistries } from './registries';
import { rendererInNode } from './render/rendererInNode';
import { bundled } from './worldRig';

/*
 * The one thing the player says about itself: that it runs, and on what — or
 * what it failed on. A page the device server serves has a listener for it;
 * an export has none.
 */

/** What a target hears under the event's name, written out as a listener writes it. */
function listen(target: EventTarget): unknown[] {
  const heard: unknown[] = [];
  target.addEventListener('three-studio:player', (event) => {
    if (event instanceof CustomEvent) heard.push(event.detail);
  });
  return heard;
}

describe('the player’s announcement', () => {
  it('hands a listener the very objects the player runs', () => {
    const target = new EventTarget();
    const heard = listen(target);
    const registries = sampledRegistries();
    const running = {
      state: 'running',
      backend: 'webgl',
      renderer: rendererInNode(),
      game: new Game({
        time: new StudioTime(),
        source: { read: () => Promise.reject(new Error('no scene')) },
        registries,
        bundles: bundled(new Map()),
        assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
        settings: settingsWith(),
      }),
      start: () => undefined,
    } as const;

    announcePlayer(running, target);

    expect(heard).toHaveLength(1);
    expect(heard[0]).toBe(running);
  });

  it('carries what the player failed on', () => {
    const target = new EventTarget();
    const heard = listen(target);

    announcePlayer({ state: 'failed', error: 'This build lists no scene to start on.' }, target);

    expect(heard).toEqual([{ state: 'failed', error: 'This build lists no scene to start on.' }]);
  });
});

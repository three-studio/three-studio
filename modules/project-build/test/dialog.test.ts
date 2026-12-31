import { fixedId, type SceneEntry, type SceneId } from '@three-studio/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProfileScenes } from '../src/editor/dialog/ProfileScenes';

/*
 * Build…'s scene rows: what a profile ships, and what ships beside it
 * whatever it ticks.
 */

const scene = (id: SceneId, name: string): SceneEntry => ({
  id,
  name,
  path: `scenes/${name}.scene.json`,
  shadowedBy: null,
});

/** The markup of the row naming `name`: its label, whole. */
function rowOf(markup: string, name: string): string {
  const at = markup.indexOf(`>${name}</span>`);
  if (at < 0) throw new Error(`no row ${name}`);
  return markup.slice(markup.lastIndexOf('<label', at), markup.indexOf('</label>', at));
}

describe('Build…', () => {
  it('says which scene is the entry, and which is persistent, ticked or not', () => {
    const main = scene(fixedId('scene', 'main'), 'Main');
    const level = scene(fixedId('scene', 'level'), 'Level');
    const hud = scene(fixedId('scene', 'hud'), 'Hud');
    const markup = renderToStaticMarkup(
      createElement(ProfileScenes, { known: [main, level, hud], startScene: main.id, ticked: [main.id, level.id], persistent: [hud.id, level.id], onChange: () => {} }),
    );

    expect(rowOf(markup, 'Main')).toContain('entry');
    expect(rowOf(markup, 'Main')).not.toContain('persistent');
    expect(rowOf(markup, 'Level')).toContain('persistent');
    expect(rowOf(markup, 'Hud')).toContain('persistent');
  });

  it('marks the project’s start scene when it is not ticked, wherever it is in the list', () => {
    const [main, level] = [scene(fixedId('scene', 'main'), 'Main'), scene(fixedId('scene', 'level'), 'Level')];
    const rows = (ticked: readonly SceneId[]) =>
      renderToStaticMarkup(createElement(ProfileScenes, { known: [level, main], startScene: main.id, ticked, persistent: [], onChange: () => {} }));

    expect(rowOf(rows([level.id]), 'Main')).toContain('start scene');
    expect(rows([main.id])).not.toContain('start scene');
  });
});

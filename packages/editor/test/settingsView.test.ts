import {
  activateCore,
  defineSetting,
  devicesPort,
  editorSnapMove,
  editorSnapRotate,
  fixedId,
  noOverrides,
  physicsGravity,
  physicsLayers,
  renderingShadows,
  scenesPersistent,
  type SceneEntry,
  type SceneId,
  type SchemaField,
  type Setting,
  type SettingsJson,
} from '@three-studio/core';
import { activateRuntime } from '@three-studio/runtime';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { activateEditor } from '../src/activate';
import { createEditorRegistries, type EditorRegistries } from '../src/registries';
import { RegistriesContext } from '../src/registriesContext';
import { ServicesContext } from '../src/servicesContext';
import type { EditorServices } from '../src/services/services';
import { saveSettings } from '../src/services/settings';
import { Contained } from '../src/shell/Contained';
import { SettingsPageBody, settingRow } from '../src/shell/SettingsDialog';
import { DerivedRow } from '../src/settings/DerivedRow';
import { draftOf } from '../src/settings/draft';
import { PersistentScenesList } from '../src/settings/drawers/PersistentScenesDrawer';
import { settingDrawer } from '../src/settings/drawer';
import { settingsPages, type SettingsPage } from '../src/settings/pages';
import { builtInRegistries } from './registries';
import { testServices } from './services';

const registries = builtInRegistries();
const services = testServices({ registries });

/** Registries with the kernel's parts and whatever `own` registers after them. */
function withOwn(own: (registries: EditorRegistries) => void): EditorRegistries {
  const made = createEditorRegistries();
  activateCore(made);
  activateRuntime(made);
  activateEditor(made);
  own(made);
  return made;
}

function pageOf(pages: readonly SettingsPage[], label: string): SettingsPage {
  const page = pages.find((candidate) => candidate.label === label);
  if (page === undefined) throw new Error(`no page ${label}`);
  return page;
}

/** A page's rows as text: a section's title, or a setting's id. */
function rowsOf(page: SettingsPage): string[] {
  return page.rows.map((row) => (row.kind === 'section' ? `§ ${row.title}` : `${row.setting.id}${row.drawer ? ' (drawer)' : ''}`));
}

function within(children: ReactNode, own: EditorServices = services, regs: EditorRegistries = registries): string {
  return renderToStaticMarkup(
    createElement(RegistriesContext.Provider, { value: regs }, createElement(ServicesContext.Provider, { value: own }, children)),
  );
}

const nothing = () => undefined;

/** A field's derived row, as markup. */
function derived(field: SchemaField, value: unknown, problem: string | null = null): string {
  return renderToStaticMarkup(createElement(DerivedRow, { field, value, problem, onChange: nothing }));
}

describe('the pages', () => {
  it('are the project’s categories, then Three Studio’s, each group by order', () => {
    expect(settingsPages(registries).map((page) => `${page.scope} ${page.label}`)).toEqual([
      'project Project',
      'project Rendering',
      'project Physics',
      'application Editor',
      'application Devices',
      'application Shortcuts',
    ]);
  });

  it('list a category’s settings in registration order, under their sections, those not shown left out', () => {
    const pages = settingsPages(registries);
    // `build.profiles` and `build.activeProfile` are Package…'s: no row here.
    expect(rowsOf(pageOf(pages, 'Project'))).toEqual([
      '§ Scenes',
      'scenes.loading (drawer)',
      'scenes.persistent (drawer)',
      '§ Simulation',
      'physics.fixedRate',
      'physics.maxSubsteps',
    ]);
    expect(rowsOf(pageOf(pages, 'Rendering'))).toEqual([
      'rendering.forceWebGL',
      'rendering.antialias',
      'rendering.maxPixelRatio',
      'rendering.shadows',
      'rendering.shadowMapSize',
      'rendering.exposure',
      'rendering.batching',
    ]);
    expect(rowsOf(pageOf(pages, 'Physics'))).toEqual([
      '§ Simulation',
      'physics.gravity',
      '§ Collision',
      'physics.layers (drawer)',
    ]);
    expect(rowsOf(pageOf(pages, 'Editor'))).toEqual([
      '§ Snapping',
      'editor.snap.move',
      'editor.snap.rotate',
      'editor.snap.scale',
      '§ Memory',
      'editor.assetCache.idleBudget',
    ]);
    expect(rowsOf(pageOf(pages, 'Devices'))).toEqual([
      '§ Connection',
      'devices.port',
      'devices.transport',
      'devices.address (drawer)',
      '§ Launch',
      'devices.liveReload',
      'devices.launch.forceWebGL',
      'devices.launch.maxPixelRatio',
      'devices.launch.stats',
    ]);
  });

  it('show a setting whose category no part registered on a page named by its id, after its group’s', () => {
    const orphan = defineSetting({
      id: fixedId('setting', 'absent.depth'),
      scope: 'project',
      category: fixedId('settingsCategory', 'absent'),
      field: { type: 'number', label: 'Depth', default: 1 },
    });
    const own = withOwn((made) => made.settings.register(orphan));
    expect(settingsPages(own).map((page) => page.label)).toEqual([
      'Project',
      'Rendering',
      'Physics',
      'absent',
      'Editor',
      'Devices',
      'Shortcuts',
    ]);
    expect(rowsOf(pageOf(settingsPages(own), 'absent'))).toEqual(['absent.depth']);
  });

  it('render a page: its title, its category’s page, then its rows, a drawer in place of its setting’s', () => {
    const draft = draftOf({ project: noOverrides(), application: noOverrides() });
    const body = (label: string) => within(createElement(SettingsPageBody, { page: pageOf(settingsPages(registries), label), draft, put: nothing }));
    const physics = body('Physics');
    expect(physics).toContain('Gravity');
    expect(physics).toContain('Simulation');
    expect(physics).toContain('Collision matrix');
    expect(physics).toContain('Default');
    expect(body('Rendering')).toContain('Batching');
    // The Project page's own top, which the fresh window has no project for, then the loading scene's drawer.
    expect(body('Project')).toContain('None — swap straight over');
    expect(body('Project')).toContain('Persistent scenes');
  });
});

/*
 * The persistent scenes' rows, driven through their props: each listed scene by
 * name in order, Up, Down and Remove on each, then the scenes to add.
 */
describe('the persistent scenes drawer', () => {
  const entry = (id: SceneId, name: string, shadowedBy: string | null = null): SceneEntry => ({
    id,
    name,
    path: `scenes/${name}.scene.json`,
    shadowedBy,
  });
  const hud = entry(fixedId('scene', 'hud'), 'Hud');
  const music = entry(fixedId('scene', 'music'), 'Music');
  const level = entry(fixedId('scene', 'level'), 'Level');
  const twin = entry(fixedId('scene', 'twin'), 'Twin', 'scenes/Hud.scene.json');
  const gone = fixedId('scene', 'gone');

  /** Every element under `node`, the list's own markup — it calls no hook, so it renders as a function. */
  function elementsOf(node: unknown): ReactElement[] {
    if (Array.isArray(node)) return node.flatMap(elementsOf);
    if (!isValidElement(node)) return [];
    const props: unknown = node.props;
    const children = typeof props === 'object' && props !== null && 'children' in props ? props.children : null;
    return [node, ...elementsOf(children)];
  }

  function listOf(listed: readonly SceneId[]) {
    const changes: SceneId[][] = [];
    const tree = PersistentScenesList({ listed, scenes: [hud, music, level, twin], onChange: (value) => changes.push(value) });
    const labelled = (label: string): Record<string, unknown> => {
      const found = elementsOf(tree).find((element) => {
        const props: unknown = element.props;
        return typeof props === 'object' && props !== null && 'aria-label' in props && props['aria-label'] === label;
      });
      const props: unknown = found?.props;
      if (typeof props !== 'object' || props === null) throw new Error(`nothing labelled ${label}`);
      return { ...props };
    };
    const press = (label: string) => {
      const { onClick } = labelled(label);
      if (typeof onClick === 'function') onClick();
    };
    return { changes, labelled, press, markup: renderToStaticMarkup(tree) };
  }

  it('names the listed scenes in order, a missing one by its id, and offers the unshadowed scenes not listed', () => {
    const { markup, labelled } = listOf([music.id, gone, hud.id]);
    expect(markup.indexOf('Music')).toBeLessThan(markup.indexOf('Missing scene (gone)'));
    expect(markup.indexOf('Missing scene (gone)')).toBeLessThan(markup.indexOf('Hud'));
    const offered = elementsOf(labelled('Add a persistent scene')['children'])
      // The first, keyless, is the prompt.
      .flatMap((element) => (element.type === 'option' && element.key !== null ? [element.key] : []));
    expect(offered).toEqual([level.id]);
  });

  it('moves a scene up and down, removes one, a missing one included, and adds one', () => {
    const { changes, press, labelled } = listOf([hud.id, gone, music.id]);
    press('Move Hud up');
    press('Move Hud down');
    press('Move Music up');
    press('Remove Missing scene');
    const add = labelled('Add a persistent scene')['onChange'];
    if (typeof add === 'function') add({ target: { value: level.id } });
    expect(labelled('Move Hud up')['disabled']).toBe(true);
    expect(labelled('Move Music down')['disabled']).toBe(true);
    expect(changes).toEqual([
      [hud.id, gone, music.id],
      [gone, hud.id, music.id],
      [hud.id, music.id, gone],
      [hud.id, music.id],
      [hud.id, gone, music.id, level.id],
    ]);
  });

  it('saves the persistent scenes alone', async () => {
    const sent: SettingsJson[] = [];
    const draft = draftOf({ project: noOverrides(), application: noOverrides() }).put(scenesPersistent, [hud.id, music.id]);
    await saveSettings(
      { project: { setSettings: async (change) => void sent.push(change) }, settings: { setApplication: async () => {} } },
      draft.change(),
    );
    expect(sent).toEqual([{ 'scenes.persistent': [hud.id, music.id] }]);
  });
});

describe('a derived row', () => {
  it('is drawn for each kind a field can say', () => {
    expect(derived({ type: 'boolean', label: 'On', default: false }, true)).toMatch(/type="checkbox"[^>]*checked/);
    expect(derived({ type: 'number', label: 'Ratio', default: 2, min: 1, max: 3, step: 0.5 }, 2.5)).toMatch(
      /type="number" min="1" max="3" step="0.5"[^>]*value="2.5"/,
    );
    expect(derived({ type: 'string', label: 'Name', default: '' }, 'Ada')).toContain('value="Ada"');
    expect(derived({ type: 'color', label: 'Tint', default: '#ffffff' }, '#ff0000')).toContain('value="#ff0000"');
    expect(
      derived({ type: 'enum', label: 'Size', default: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }, 'b'),
    ).toContain('<option value="b" selected="">B</option>');
    expect(derived({ type: 'vec3', label: 'Gravity', default: [0, -9.81, 0] }, [1, 2, 3]).match(/type="number"/g)).toHaveLength(3);
    expect(derived({ type: 'vec2', label: 'Size', default: [1, 1] }, [4, 5])).toContain('value="5"');
    const object = derived({ type: 'object', label: 'Fog', fields: { near: { type: 'number', label: 'Near', default: 1 } } }, { near: 7 });
    expect(object).toContain('Fog');
    expect(object).toContain('value="7"');
    const union = derived(
      {
        type: 'union',
        label: 'Shape',
        default: 'ball',
        variants: {
          ball: { label: 'Ball', fields: { radius: { type: 'number', label: 'Radius', default: 1 } } },
          cube: { label: 'Cube', fields: { side: { type: 'number', label: 'Side', default: 1 } } },
        },
      },
      { kind: 'cube', side: 4 },
    );
    expect(union).toContain('<option value="cube" selected="">Cube</option>');
    expect(union).toContain('Side');
    expect(union).not.toContain('Radius');
  });

  it('shows radians in degrees', () => {
    expect(derived(editorSnapRotate.field, Math.PI / 12)).toContain('value="15"');
  });

  it('draws nothing for what only a drawer draws', () => {
    expect(derived(physicsLayers.field, [])).toBe('');
    expect(derived({ type: 'asset', label: 'Model', kind: 'model' }, null)).toBe('');
    expect(derived({ type: 'entity', label: 'Target' }, null)).toBe('');
  });
});

describe('a drawer', () => {
  /** The element a row is drawn as. */
  const rowElement = (regs: EditorRegistries, label: string, id: string): ReactElement<{ contribution: unknown; fallback: ReactNode }> => {
    const row = pageOf(settingsPages(regs), label).rows.find((candidate) => candidate.kind === 'setting' && candidate.setting.id === id);
    if (row === undefined) throw new Error(`no row ${id}`);
    const element = settingRow(row, draftOf({ project: noOverrides(), application: noOverrides() }), nothing);
    if (!isValidElement<{ contribution: unknown; fallback: ReactNode }>(element)) throw new Error('no element');
    return element;
  };

  it('draws in place of its setting’s row, contained, with nothing to fall back on for a list', () => {
    const element = rowElement(registries, 'Physics', 'physics.layers');
    expect(element.type).toBe(Contained);
    expect(element.props.contribution).toEqual({ kind: 'setting drawer', id: 'physics.layers' });
    expect(element.props.fallback).toBeNull();
  });

  it('falls back on its setting’s derived row where its field has one', () => {
    const depth = defineSetting({
      id: fixedId('setting', 'own.depth'),
      scope: 'project',
      category: fixedId('settingsCategory', 'own'),
      field: { type: 'number', label: 'Depth', default: 1 },
    });
    const throwing = () => {
      throw new Error('broken on purpose');
    };
    const own = withOwn((made) => {
      made.settings.register(depth);
      made.settingsCategories.register({
        id: fixedId('settingsCategory', 'own'),
        label: 'Own',
        scope: 'project',
        order: 90,
        drawers: [settingDrawer(depth, throwing)],
      });
    });
    const element = rowElement(own, 'Own', 'own.depth');
    expect(element.type).toBe(Contained);
    expect(isValidElement(element.props.fallback)).toBe(true);
    expect(renderToStaticMarkup(createElement('div', null, element.props.fallback))).toContain('Depth');
  });

  it('is given its value by its handle, and puts a change through it', () => {
    const puts: [Setting<unknown>, unknown][] = [];
    const draft = draftOf({ project: noOverrides(), application: noOverrides() }).put(physicsGravity, [0, -1, 0]);
    const element = settingDrawer(physicsGravity, ({ value, onChange }) => {
      expect(value).toEqual([0, -1, 0]);
      onChange([0, -2, 0]);
      return null;
    }).render(draft, (setting, value) => puts.push([setting, value]));
    renderToStaticMarkup(createElement('div', null, element));
    expect(puts).toEqual([[physicsGravity, [0, -2, 0]]]);
  });
});

describe('the draft', () => {
  const fresh = () => draftOf({ project: noOverrides(), application: noOverrides() });

  it('keeps a refused value where it was typed, says why under its row, and holds Save', () => {
    const draft = fresh().put(devicesPort, 70000);
    expect(draft.shown(devicesPort)).toBe(70000);
    expect(draft.value(devicesPort)).toBe(7700);
    expect(draft.problem(devicesPort)).toBe('must be a whole number from 1 to 65535');
    expect(draft.blocked).toBe('Port: must be a whole number from 1 to 65535');
    expect(derived(devicesPort.field, draft.shown(devicesPort), draft.problem(devicesPort))).toContain(
      'must be a whole number from 1 to 65535',
    );
    const fixed = draft.put(devicesPort, 8080);
    expect(fixed.blocked).toBeNull();
    expect(fixed.value(devicesPort)).toBe(8080);
  });

  it('names where in a list a refusal is', () => {
    const draft = fresh().put(physicsLayers, [{ id: 'default', name: 'Default', ignores: [] }, { id: 'x', name: 3, ignores: [] }]);
    expect(draft.problem(physicsLayers)).toMatch(/^\[1\]\.name: /);
  });

  it('saves each scope’s changes to its own file, the settings put and no others', async () => {
    const sent: { project: SettingsJson[]; application: SettingsJson[] } = { project: [], application: [] };
    const draft = fresh().put(renderingShadows, false).put(editorSnapMove, 0.25).put(physicsGravity, [0, -3, 0]);
    await saveSettings(
      {
        project: { setSettings: async (change) => void sent.project.push(change) },
        settings: { setApplication: async (change) => void sent.application.push(change) },
      },
      draft.change(),
    );
    expect(sent).toEqual({
      project: [{ 'rendering.shadows': false, 'physics.gravity': [0, -3, 0] }],
      application: [{ 'editor.snap.move': 0.25 }],
    });
  });

  it('sends nothing for a scope nothing was put in', async () => {
    const calls: string[] = [];
    await saveSettings(
      {
        project: { setSettings: async () => void calls.push('project') },
        settings: { setApplication: async () => void calls.push('application') },
      },
      fresh().put(editorSnapMove, 0.25).change(),
    );
    expect(calls).toEqual(['application']);
  });
});

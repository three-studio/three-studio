import {
  PROJECT_FORMAT_VERSION,
  assertDefined,
  createEmptyScene,
  createEntity,
  createModelEntity,
  createPrefabInstance,
  fixedId,
  instancedId,
  sceneName,
  type EntityId,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
  prefabKind,
} from '@three-studio/core';
import type { MenuEntry, MenuItem } from '@three-studio/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { contextFor, currentContext, defineCommand, type EditorContext } from '../src/commands/command';
import { save, toggleVisibility, undo } from '../src/commands/editCommands';
import { addEntity } from '../src/commands/sceneCommands';
import {
  deleteScene,
  duplicateScene,
  newScene,
  renameScene,
  revealScene,
  revertScene,
  saveSceneAs,
  sceneSettings,
  setStartScene,
} from '../src/commands/sceneFileCommands';
import { showInFileManagerLabel } from '../src/platform';
import { createEditorRegistries, type EditorRegistries, type MenuSection } from '../src/registries';
import { isUsableLayout } from '../src/services/layout';
import { commandEntry } from '../src/shell/commandEntry';
import {
  ADD_MENU,
  EDIT_MENU,
  FILE_MENU,
  HIERARCHY_ROW_MENU,
  LAYOUTS_MENU,
  SCENE_MENU,
  WINDOW_MENU,
  buildMenu,
} from '../src/shell/menus';
import { sampledRegistries } from './registries';
import {
  captureConsole,
  seed,
  testHost,
  testServices,
  seedDocuments,
} from './services';

const registries = sampledRegistries();
const services = testServices({ registries });

/*
 * Every menu is an id that sections fill, and the rows are the commands' own.
 * What is pinned here is the mechanism — order, separators, what is left out —
 * and each kernel menu, row by row, in the states a window builds it in: the
 * rows each menu had when it was written out by hand in the menu bar, the
 * Scene menu's builder and the Hierarchy panel.
 */

/** What a menu reads, top to bottom: `─` a separator, `✓` a check, `▸` a submenu, then the key, `(greyed)` and the detail. */
function read(menu: readonly MenuEntry[]): string[] {
  return menu.map((entry) =>
    entry === null
      ? '─'
      : [
          entry.checked === true ? '✓ ' : '',
          entry.label,
          entry.submenu === undefined ? '' : ' ▸',
          entry.shortcut === undefined ? '' : ` ${entry.shortcut}`,
          entry.disabled === true ? ' (greyed)' : '',
          entry.detail === undefined ? '' : ` · ${entry.detail}`,
        ].join(''),
  );
}

/** What a menu reads, by label alone. */
const labels = (menu: readonly MenuEntry[]): string[] => menu.map((entry) => entry?.label ?? '─');

function row(menu: readonly MenuEntry[], label: string): MenuItem {
  const found = menu.find((entry) => entry?.label === label);
  if (!found) throw new Error(`no row "${label}" in ${labels(menu).join(' · ')}`);
  return found;
}

const submenu = (menu: readonly MenuEntry[], label: string): readonly MenuEntry[] => row(menu, label).submenu ?? [];

/** The rows of a submenu that has no separators. */
function rowsIn(menu: readonly MenuEntry[], label: string): MenuItem[] {
  return submenu(menu, label).map((entry) => {
    if (entry === null) throw new Error(`a separator in ${label}`);
    return entry;
  });
}

const context = (): EditorContext => currentContext(registries, services);
const menuOf = (menu: typeof FILE_MENU, ctx: EditorContext = context()) => buildMenu(registries, menu, ctx);

beforeEach(() => {
  services.documents.load(createEmptyScene());
  services.documents.select([]);
  seed(services.project.store, { summary: null, project: null, scenes: [], sceneId: null, saving: false });
});

afterEach(() => {
  if (services.play.store.getState().playState !== 'stopped') services.play.stop();
  vi.restoreAllMocks();
});

describe('a menu built from its sections', () => {
  const MENU = fixedId('menu', 'test');
  const OTHER = fixedId('menu', 'test.sub');
  const EMPTY = fixedId('menu', 'test.empty');

  const A = fixedId('command', 'test.a');
  const B = fixedId('command', 'test.b');
  const C = fixedId('command', 'test.c');

  /** Registries holding three commands, labelled by their ids' last letter, and the sections a test hands. */
  function withSections(...sections: MenuSection[]): EditorRegistries {
    const own = createEditorRegistries();
    for (const id of [A, B, C]) {
      own.commands.register(defineCommand({ id, label: () => id.slice(-1).toUpperCase(), can: () => true, run: () => {} }));
    }
    for (const section of sections) own.menuSections.register(section);
    return own;
  }
  const build = (own: EditorRegistries, menu = MENU) => labels(buildMenu(own, menu, contextFor(own, services, [])));

  it('lists its sections by order, ties in the order they registered, one separator between two', () => {
    const own = withSections(
      { id: fixedId('menuSection', 'late'), menu: MENU, order: 20, entries: [C] },
      { id: fixedId('menuSection', 'early'), menu: MENU, order: 10, entries: [A] },
      { id: fixedId('menuSection', 'tie'), menu: MENU, order: 10, entries: [B] },
      { id: fixedId('menuSection', 'elsewhere'), menu: OTHER, order: 0, entries: [A] },
    );
    expect(build(own)).toEqual(['A', '─', 'B', '─', 'C']);
  });

  it('leaves out an empty section and its separator, never doubling, starting or ending on one', () => {
    const own = withSections(
      { id: fixedId('menuSection', 'missing'), menu: MENU, order: 5, entries: [fixedId('command', 'test.absent')] },
      { id: fixedId('menuSection', 'one'), menu: MENU, order: 10, entries: [A] },
      { id: fixedId('menuSection', 'none'), menu: MENU, order: 15, entries: [{ rows: () => [] }] },
      { id: fixedId('menuSection', 'two'), menu: MENU, order: 20, entries: [B] },
      { id: fixedId('menuSection', 'emptySubmenu'), menu: MENU, order: 30, entries: [{ label: 'Nothing', submenu: EMPTY }] },
    );
    expect(build(own)).toEqual(['A', '─', 'B']);
  });

  it('leaves out a section its condition refuses', () => {
    const own = withSections(
      { id: fixedId('menuSection', 'one'), menu: MENU, order: 10, entries: [A] },
      { id: fixedId('menuSection', 'refused'), menu: MENU, order: 20, when: () => false, entries: [B] },
      { id: fixedId('menuSection', 'asked'), menu: MENU, order: 30, when: (ctx) => ctx.selection.isEmpty, entries: [C] },
    );
    expect(build(own)).toEqual(['A', '─', 'C']);
  });

  it('leaves out a section whose rows or condition throw, said once, its neighbours and their separator right', () => {
    const lines = captureConsole(services.console);
    const boom = (): never => {
      throw new Error('boom');
    };
    const own = withSections(
      { id: fixedId('menuSection', 'one'), menu: MENU, order: 10, entries: [A] },
      { id: fixedId('menuSection', 'rows'), menu: MENU, order: 20, entries: [B, { rows: boom }] },
      { id: fixedId('menuSection', 'when'), menu: MENU, order: 30, when: boom, entries: [B] },
      { id: fixedId('menuSection', 'two'), menu: MENU, order: 40, entries: [C] },
    );
    expect(build(own)).toEqual(['A', '─', 'C']);
    expect(build(own)).toEqual(['A', '─', 'C']);
    expect(lines().map((line) => line.split(' threw')[0])).toEqual([
      'The menu section rows',
      'The menu section when',
    ]);
  });

  it('builds a submenu from its own sections, and places rows built with the menu as they come', () => {
    const own = withSections(
      { id: fixedId('menuSection', 'head'), menu: MENU, order: 10, entries: [A, { label: 'More', submenu: OTHER }] },
      { id: fixedId('menuSection', 'rows'), menu: MENU, order: 20, entries: [{ rows: () => [{ label: 'X' }, { label: 'Y' }] }, C] },
      { id: fixedId('menuSection', 'sub'), menu: OTHER, order: 10, entries: [B] },
    );
    const menu = buildMenu(own, MENU, contextFor(own, services, []));
    expect(labels(menu)).toEqual(['A', 'More', '─', 'X', 'Y', 'C']);
    expect(labels(submenu(menu, 'More'))).toEqual(['B']);
  });
});

describe('a row is its command', () => {
  it('follows undo from greyed to the gesture it would take back', () => {
    const before = commandEntry(undo, context());
    expect(before.label).toBe('Undo');
    expect(before.disabled).toBe(true);
    expect(before.shortcut).toBe(services.shortcuts.hint(undo.id));
    expect(before.shortcut).toBeDefined();

    const cube = samples.boxEntity();
    addEntity(services.documents, cube);

    const after = commandEntry(undo, context());
    expect(after.label).toBe(`Undo Add ${cube.entity.name}`);
    expect(after.disabled).toBe(false);
  });

  it('gives a command bound to no key no hint, and one that toggles nothing no check', () => {
    const entry = commandEntry(newScene, context());
    expect(entry.shortcut).toBeUndefined();
    expect('checked' in entry).toBe(false);
  });

  it('acts on the context it is given: the entity it names, with nothing selected', () => {
    const id = addEntity(services.documents, samples.boxEntity());
    // `addEntity` selects what it creates; the row has to work from its own
    // context, the way a right-click outside the selection does.
    services.documents.select([]);

    const entry = commandEntry(toggleVisibility, contextFor(registries, services, [id]));
    expect(entry.label).toBe('Hide');
    expect(entry.disabled).toBe(false);

    entry.onSelect?.();
    expect(services.documents.content().entities.get(id)?.visible).toBe(false);

    // Without a context the row reads the selection, which is empty.
    expect(commandEntry(toggleVisibility, context()).disabled).toBe(true);
  });
});

describe('the bar', () => {
  it('holds File, Edit, Add, Scene and Window, in that order', () => {
    expect([...registries.menuBar.values()].sort((a, b) => a.order - b.order).map((menu) => menu.label)).toEqual([
      'File',
      'Edit',
      'Add',
      'Scene',
      'Window',
    ]);
  });

  it('names every command its sections list', () => {
    for (const section of registries.menuSections.values()) {
      for (const entry of section.entries) {
        if (typeof entry === 'string') expect(registries.commands.get(entry), `${section.id}: ${entry}`).toBeDefined();
      }
    }
  });
});

describe('File', () => {
  it('opens and closes the project, then packages it', () => {
    expect(read(menuOf(FILE_MENU))).toEqual(['Open Project…', 'Close Project', '─', 'Package…']);
  });

  it('opens Package… through the window, where the bar kept it to itself', () => {
    row(menuOf(FILE_MENU), 'Package…').onSelect?.();
    expect(services.ui.store.getState().dialog).toEqual({ kind: 'package' });
    services.ui.closeDialog();
  });

  it('launches the project picked, and nothing when the picker is cancelled', async () => {
    const launch = vi.spyOn(services.host.project, 'launch').mockImplementation(async () => {});
    const browse = vi.spyOn(services.host.project, 'browseForProject').mockImplementation(async () => null);
    row(menuOf(FILE_MENU), 'Open Project…').onSelect?.();
    await vi.waitFor(() => expect(browse).toHaveBeenCalledTimes(1));
    expect(launch).not.toHaveBeenCalled();

    browse.mockImplementation(async () => '/projects/Races');
    row(menuOf(FILE_MENU), 'Open Project…').onSelect?.();
    await vi.waitFor(() => expect(launch.mock.calls).toEqual([['/projects/Races']]));
  });
});

describe('Edit', () => {
  it('with nothing selected', () => {
    expect(read(menuOf(EDIT_MENU))).toEqual([
      'Command Palette… ⌘⇧P',
      '─',
      'Undo ⌘Z (greyed)',
      'Redo ⌘⇧Z (greyed)',
      'Keep Tuned Values (greyed)',
      '─',
      'Duplicate ⌘D (greyed)',
      'Delete ⌫ (greyed)',
      'Group Selection ⌘G (greyed)',
      '─',
      'Project Settings…',
      'Three Studio Settings… ⌘,',
    ]);
  });

  it('with a locked entity selected: what a lock refuses greyed, saying nothing', () => {
    const id = addEntity(services.documents, samples.boxEntity());
    services.documents.mutate('Lock', (draft) => {
      const entity = draft.entities.get(id);
      if (entity) entity.locked = true;
    });
    services.documents.select([id]);
    expect(read(menuOf(EDIT_MENU))).toEqual([
      'Command Palette… ⌘⇧P',
      '─',
      'Undo Lock ⌘Z',
      'Redo ⌘⇧Z (greyed)',
      'Keep Tuned Values (greyed)',
      '─',
      'Duplicate ⌘D',
      'Delete ⌫ (greyed)',
      'Group Selection ⌘G (greyed)',
      '─',
      'Project Settings…',
      'Three Studio Settings… ⌘,',
    ]);
  });

  it('during Play: every edit greyed, and why', () => {
    services.documents.select([addEntity(services.documents, samples.boxEntity())]);
    services.play.play();
    expect(read(menuOf(EDIT_MENU))).toEqual([
      'Command Palette… ⌘⇧P',
      '─',
      'Undo Add Box ⌘Z (greyed) · Stop to edit',
      'Redo ⌘⇧Z (greyed)',
      'Keep Tuned Values (greyed)',
      '─',
      'Duplicate ⌘D (greyed) · Stop to edit',
      'Delete ⌫ (greyed) · Stop to edit',
      'Group Selection ⌘G (greyed) · Stop to edit',
      '─',
      'Project Settings…',
      'Three Studio Settings… ⌘,',
    ]);
  });

  it('opens the settings through the window, Project Settings… on the project’s page, Three Studio Settings… on the editor’s', () => {
    row(menuOf(EDIT_MENU), 'Project Settings…').onSelect?.();
    expect(services.ui.store.getState().dialog).toEqual({ kind: 'settings', category: 'project' });
    row(menuOf(EDIT_MENU), 'Three Studio Settings…').onSelect?.();
    expect(services.ui.store.getState().dialog).toEqual({ kind: 'settings', category: 'editor' });
    services.ui.closeDialog();
  });
});

describe('Add', () => {
  it('offers an empty and a group, then a submenu per group the types offer', () => {
    expect(read(menuOf(ADD_MENU))).toEqual([
      'Empty (Group)',
      'Group Selection ⌘G (greyed)',
      '─',
      ...registries.addMenu
        .values()
        .map((group) => group.label)
        .filter((label, index, all) => all.indexOf(label) === index)
        .map((label) => `${label} ▸`),
    ]);
  });

  it('adds an empty, and refuses it during Play, saying why', () => {
    row(menuOf(ADD_MENU), 'Empty (Group)').onSelect?.();
    expect([...services.documents.content().entities.values()].map((entity) => entity.name)).toEqual(['Empty']);

    services.play.play();
    expect(read(menuOf(ADD_MENU)).slice(0, 2)).toEqual([
      'Empty (Group) (greyed) · Stop to edit',
      'Group Selection ⌘G (greyed) · Stop to edit',
    ]);
  });
});

describe('Window', () => {
  it('lists the registered panels, then Layouts ▸', () => {
    // No dock under vitest: no panel is open, so none is checked.
    expect(read(menuOf(WINDOW_MENU))).toEqual(['Viewport', 'Hierarchy', 'Inspector', 'Project', 'Console', '─', 'Layouts ▸']);
  });

  it('checks the panels the dock holds, and a row toggles its panel', () => {
    const own = testServices({ registries });
    const open = new Set(['viewport', 'project']);
    const close = vi.fn();
    own.layout.attachDock({
      getPanel: vi.fn().mockImplementation((id: string) => (open.has(id) ? { id, api: { close } } : undefined)),
      addPanel: vi.fn(),
      panels: [],
      toJSON: vi.fn(),
      fromJSON: vi.fn(),
    });
    const rows = buildMenu(registries, WINDOW_MENU, currentContext(registries, own));
    expect(read(rows).slice(0, 5)).toEqual(['✓ Viewport', 'Hierarchy', 'Inspector', '✓ Project', 'Console']);

    row(rows, 'Project').onSelect?.();
    expect(close).toHaveBeenCalledOnce();
  });

  it('holds the Layouts menu: the default, the saved layouts, saving the one in use', () => {
    expect(read(submenu(menuOf(WINDOW_MENU), 'Layouts'))).toEqual(['Default Layout', '─', 'Save Current Layout…']);
  });
});

describe('Layouts', () => {
  /** A window whose host keeps what it is handed: the layouts file is written at each change. */
  const writing = () => testServices({ registries, host: testHost({ 'prefs:saveLayouts': () => undefined }).bridge });
  /** The smallest layout that shows something: the Viewport, alone. */
  const shown = {
    grid: { root: { type: 'branch', data: [{ type: 'leaf', data: { views: ['viewport'] } }] }, width: 1, height: 1, orientation: 'HORIZONTAL' },
    panels: { viewport: { id: 'viewport', contentComponent: 'viewport', title: 'Viewport' } },
  };
  const layout = () => {
    if (!isUsableLayout(shown)) throw new Error('a layout this build cannot show');
    return shown;
  };

  it('lists the saved layouts by name between the default and Save, and a delete takes its row out', () => {
    const own = writing();
    own.layout.saveTemplate('Wide', layout());
    own.layout.saveTemplate('Animation', layout());

    const menu = () => buildMenu(registries, LAYOUTS_MENU, currentContext(registries, own));
    expect(read(menu())).toEqual(['Default Layout', '─', 'Animation', 'Wide', '─', 'Save Current Layout…']);

    row(menu(), 'Wide').onDelete?.();
    expect(read(menu())).toEqual(['Default Layout', '─', 'Animation', '─', 'Save Current Layout…']);
  });

  it('asks the dock for the default', () => {
    const own = writing();
    row(buildMenu(registries, LAYOUTS_MENU, currentContext(registries, own)), 'Default Layout').onSelect?.();
    expect(own.layout.store.getState().resets).toBe(1);
  });

  it('saves the layout in use under the name asked, refusing the default’s', async () => {
    const own = writing();
    vi.spyOn(own.layout, 'captureLayout').mockReturnValue(layout());
    const asked = vi.spyOn(own.dialogs, 'askForText').mockImplementation(async (request) => {
      expect(request.validate?.('Default')).toContain('built-in');
      return 'Mine';
    });
    row(buildMenu(registries, LAYOUTS_MENU, currentContext(registries, own)), 'Save Current Layout…').onSelect?.();
    await vi.waitFor(() => expect(own.layout.templates().map((template) => template.name)).toEqual(['Mine']));
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

/*
 * The Scene menu holds every scene gesture, and decides none of them: each row
 * is its command's label, key, verdict and state. What its sections and rows
 * decide is which rows exist, in what order, which one is checked, and where
 * the separators go — across the states a window can build it in.
 */
describe('Scene', () => {
  // In path order, as `discoverScenes` hands them over: `L` sorts before `M`.
  const LEVEL_2: SceneEntry = { id: fixedId('scene', 'level-2'), name: 'Level 2', path: 'scenes/Level 2.scene.json', shadowedBy: null };
  const MAIN: SceneEntry = { id: fixedId('scene', 'main'), name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null };

  const A = fixedId('scene', 'a');
  const B = fixedId('scene', 'b');
  const D = fixedId('scene', 'd');
  const GONE = fixedId('scene', 'gone');

  /*
   * Lists `discoverScenes` can produce, and only those: in path order by code
   * unit, each name its file's, the first file claiming an id winning it. The
   * test that let a shadowed file's row open another file held a list with none
   * of these properties.
   */
  const scene = (path: string, id: SceneId, shadowedBy: string | null = null): SceneEntry => ({
    id,
    name: sceneName(path),
    path,
    shadowedBy,
  });

  /**
   * A copy made in the Finder, which keeps the original's id. A space sorts
   * before the dot, so the copy comes first and wins the id: the original is the
   * shadowed file.
   */
  const COPY = [
    scene('scenes/Boss copy.scene.json', B),
    scene('scenes/Boss.scene.json', B, 'scenes/Boss copy.scene.json'),
    scene('scenes/Main.scene.json', A),
  ];
  /** Two scenes called Boss, each with an id of its own. */
  const HOMONYMS = [scene('scenes/Boss.scene.json', B), scene('scenes/Main.scene.json', A), scene('scenes/old/Boss.scene.json', D)];
  /** The homonyms, and a copy of Main in `old/` that keeps its id. */
  const BOTH = [...HOMONYMS, scene('scenes/old/Main.scene.json', A, 'scenes/Main.scene.json')];

  const startingOn = (startScene: SceneId): ProjectFile => ({
    version: PROJECT_FORMAT_VERSION,
    name: 'Races',
    engineVersion: '0.1.0',
    startScene,
    settings: {},
  });

  /**
   * The project as an open window leaves it, and the menu built in that window.
   * With no start scene there is no project file either, so no file is the
   * start one and Set as Start Scene is offered on any scene.
   */
  function open(scenes: readonly SceneEntry[], sceneId: SceneId | null, startScene: SceneId | null = null): () => MenuEntry[] {
    seed(services.project.store, {
      summary: { name: 'Races', path: '/projects/Races', lastOpenedAt: 1 },
      project: startScene === null ? null : startingOn(startScene),
      scenes: [...scenes],
      sceneId,
      saving: false,
    });
    return () => menuOf(SCENE_MENU);
  }

  /** Edits the document, so that it has something to save. */
  const edit = (): void => void addEntity(services.documents, samples.boxEntity());

  /** Each state the bar can build the menu in, set up from nothing. */
  const STATES: Record<string, () => () => MenuEntry[]> = {
    'one scene': () => open([MAIN], MAIN.id),
    'two scenes, on Main': () => open([LEVEL_2, MAIN], MAIN.id),
    'two scenes, on Level 2': () => open([LEVEL_2, MAIN], LEVEL_2.id),
    'a dirty document': () => {
      const menu = open([LEVEL_2, MAIN], MAIN.id);
      edit();
      return menu;
    },
    'a save in flight': () => {
      const menu = open([LEVEL_2, MAIN], MAIN.id);
      edit();
      seed(services.project.store, { saving: true });
      return menu;
    },
    'a sceneId that names no entry': () => open([LEVEL_2, MAIN], GONE),
    'homonyms, and a copy that keeps its id': () => open(BOTH, A),
    'the window on the start scene': () => open(HOMONYMS, A, A),
    'another scene the start one': () => open(HOMONYMS, A, B),
    'a start scene that names no file': () => open(HOMONYMS, A, GONE),
  };

  /** What a person sees of a row and whether it can be picked. */
  const shown = ({ label, shortcut, disabled }: MenuItem) => ({ label, shortcut, disabled });

  /** What a scene row says beside its name, and what tells it from its siblings. */
  const said = ({ key, label, detail, disabled }: MenuItem) => ({ key, label, detail, disabled });

  describe('the order', () => {
    it('reads opening, then the document against its file, then the file, then the project', () => {
      expect(labels(open([LEVEL_2, MAIN], MAIN.id)())).toEqual([
        'New Scene…',
        'Open Scene',
        'Open in New Window',
        '─',
        'Save Scene',
        'Save Scene As…',
        'Revert Scene',
        '─',
        'Duplicate Scene…',
        'Rename Scene…',
        'Delete Scene',
        '─',
        'Set as Start Scene',
        'Scene Settings…',
        showInFileManagerLabel(services.host.platform),
      ]);
    });

    it.each(Object.entries(STATES))('puts a separator only between two rows: %s', (_, state) => {
      const menu = state()();
      expect(menu[0]).not.toBeNull();
      expect(menu.at(-1)).not.toBeNull();
      menu.forEach((entry, index) => {
        if (entry === null) expect(menu[index + 1], `after entry ${index}`).not.toBeNull();
      });
    });
  });

  describe('no guard of its own', () => {
    const BOUND = [newScene, save, saveSceneAs, revertScene, duplicateScene, renameScene, deleteScene, setStartScene, sceneSettings, revealScene];

    it.each(Object.entries(STATES))("carries each command's own label, key and verdict: %s", (_, state) => {
      const menu = state()();
      // Every row that is not a submenu's heading runs a command.
      const rows = menu.filter((entry): entry is MenuItem => entry !== null && entry.submenu === undefined);
      expect(rows.map(shown)).toEqual(BOUND.map((command) => shown(commandEntry(command, context()))));
    });

    it('greys Revert Scene on a clean scene, and offers it once edited', () => {
      const menu = open([LEVEL_2, MAIN], MAIN.id);
      expect(row(menu(), 'Revert Scene').disabled).toBe(true);

      edit();
      expect(row(menu(), 'Revert Scene').disabled).toBe(false);
    });

    it('greys Delete Scene with one scene, and offers it with two', () => {
      expect(row(open([MAIN], MAIN.id)(), 'Delete Scene').disabled).toBe(true);
      expect(row(open([LEVEL_2, MAIN], MAIN.id)(), 'Delete Scene').disabled).toBe(false);
    });

    it('offers Save Scene once the document is edited, and not while it saves', () => {
      const menu = open([LEVEL_2, MAIN], MAIN.id);
      expect(services.shortcuts.hint(save.id)).toBeDefined();
      expect(row(menu(), 'Save Scene')).toMatchObject({ disabled: true, shortcut: services.shortcuts.hint(save.id) });

      edit();
      expect(row(menu(), 'Save Scene').disabled).toBe(false);

      seed(services.project.store, { saving: true });
      expect(row(menu(), 'Save Scene').disabled).toBe(true);
    });
  });

  describe('Open Scene ▸', () => {
    it("lists every scene in the list's order, the window's checked and still offered", () => {
      const rows = submenu(open([LEVEL_2, MAIN], MAIN.id)(), 'Open Scene');
      expect(rows.map((entry) => entry && { ...shown(entry), checked: entry.checked })).toEqual([
        { label: 'Level 2', shortcut: undefined, disabled: false, checked: false },
        { label: 'Main', shortcut: undefined, disabled: false, checked: true },
      ]);
    });

    it('is there with one scene, so that the actions keep their places', () => {
      expect(labels(submenu(open([MAIN], MAIN.id)(), 'Open Scene'))).toEqual(['Main']);
    });

    it('switches to the scene a row names, and not to the one already open', async () => {
      // Shown elsewhere, so the switch goes no further than its first question.
      const focusScene = vi.fn(async (_sceneId: string) => true);
      vi.spyOn(services.host.project, 'focusScene').mockImplementation(focusScene);
      const [level2, main] = submenu(open([LEVEL_2, MAIN], MAIN.id)(), 'Open Scene');

      main?.onSelect?.();
      expect(focusScene).not.toHaveBeenCalled();

      // Not at once: the window asks the main process first.
      level2?.onSelect?.();
      await vi.waitFor(() => expect(focusScene.mock.calls).toEqual([['level-2']]));
    });

    it('gives a shadowed file a row of its own, greyed, under its own name', async () => {
      const focusScene = vi.fn(async (_sceneId: string) => true);
      vi.spyOn(services.host.project, 'focusScene').mockImplementation(focusScene);
      const [copy, shadowed, main] = rowsIn(open(COPY, A)(), 'Open Scene');

      // The middle row used to read `Boss copy`, offered, and open the copy: it
      // was the command aimed at `b`, and `b` names the copy.
      expect([copy, shadowed, main].map((entry) => entry && said(entry))).toEqual([
        { key: 'scenes/Boss copy.scene.json', label: 'Boss copy', detail: undefined, disabled: false },
        { key: 'scenes/Boss.scene.json', label: 'Boss', detail: 'duplicate id', disabled: true },
        { key: 'scenes/Main.scene.json', label: 'Main', detail: undefined, disabled: false },
      ]);
      expect(shadowed?.onSelect).toBeUndefined();

      copy?.onSelect?.();
      await vi.waitFor(() => expect(focusScene.mock.calls).toEqual([['b']]));
    });

    it('names the folder of homonyms, and of them only', async () => {
      const focusScene = vi.fn(async (_sceneId: string) => true);
      vi.spyOn(services.host.project, 'focusScene').mockImplementation(focusScene);
      const rows = rowsIn(open(HOMONYMS, A)(), 'Open Scene');

      // No folder for the Boss at the top of `scenes/`: the other one's is
      // enough to tell them apart.
      expect(rows.map((entry) => [entry.label, entry.detail])).toEqual([
        ['Boss', undefined],
        ['Main', undefined],
        ['Boss', 'old'],
      ]);

      rows[0]?.onSelect?.();
      rows[2]?.onSelect?.();
      await vi.waitFor(() => expect(focusScene.mock.calls).toEqual([['b'], ['d']]));
    });

    it('keys every row by its path, since names repeat', () => {
      const rows = rowsIn(open(BOTH, A)(), 'Open Scene');
      expect(rows.map((entry) => entry.label)).toEqual(['Boss', 'Main', 'Boss', 'Main']);
      expect(rows.map((entry) => entry.key)).toEqual(BOTH.map((entry) => entry.path));
    });

    it('says the folder, then the state, on one row', () => {
      const rows = rowsIn(open(BOTH, A)(), 'Open Scene');
      expect(said(assertDefined(rows[3], 'the fourth row'))).toEqual({
        key: 'scenes/old/Main.scene.json',
        label: 'Main',
        detail: 'old · duplicate id',
        disabled: true,
      });
    });

    it("checks the file that wins the window's id, never a shadowed file carrying it", () => {
      expect(rowsIn(open(COPY, B)(), 'Open Scene').map((entry) => entry.checked)).toEqual([true, false, false]);
      expect(rowsIn(open(BOTH, A)(), 'Open Scene').map((entry) => entry.checked)).toEqual([false, true, false, false]);
    });
  });

  describe('Open in New Window ▸', () => {
    it('offers the other scene', () => {
      const rows = submenu(open([LEVEL_2, MAIN], MAIN.id)(), 'Open in New Window');
      expect(rows.map((entry) => entry && shown(entry))).toEqual([{ label: 'Level 2', shortcut: undefined, disabled: false }]);
    });

    it('is left out with one scene', () => {
      expect(labels(open([MAIN], MAIN.id)())).not.toContain('Open in New Window');
    });

    it('is left out when the other file only shadows this one', () => {
      // A copy of the window's own file, carrying its id: the walk lets the first
      // by path order answer to it, and the other can be opened nowhere. Shown
      // enabled, the heading would open an empty list.
      const copy: SceneEntry = { id: MAIN.id, name: 'Main', path: 'scenes/old/Main.scene.json', shadowedBy: 'scenes/Main.scene.json' };
      expect(labels(open([MAIN, copy], MAIN.id)())).not.toContain('Open in New Window');
    });

    it('holds the rows of Open Scene ▸ that can act, with their folder and their key', () => {
      const openSceneWindow = vi.fn(async (_sceneId: string) => {});
      vi.spyOn(services.host.project, 'openSceneWindow').mockImplementation(openSceneWindow);
      const rows = rowsIn(open(HOMONYMS, A)(), 'Open in New Window');

      expect(rows.map(said)).toEqual([
        { key: 'scenes/Boss.scene.json', label: 'Boss', detail: undefined, disabled: false },
        { key: 'scenes/old/Boss.scene.json', label: 'Boss', detail: 'old', disabled: false },
      ]);

      rows.forEach((entry) => entry.onSelect?.());
      expect(openSceneWindow.mock.calls).toEqual([['b'], ['d']]);
    });

    it("names a homonym's folder even when its namesake is not listed", () => {
      // The window is on the top-level Boss, so only the other one is listed. It
      // still says `old`: Open Scene ▸ shows both, and one file has to read the
      // same in both lists.
      const rows = rowsIn(open(HOMONYMS, B)(), 'Open in New Window');
      expect(rows.map((entry) => [entry.label, entry.detail])).toEqual([
        ['Main', undefined],
        ['Boss', 'old'],
      ]);
    });

    it("leaves out this window's scene and a shadowed file", () => {
      const rows = rowsIn(open(BOTH, A)(), 'Open in New Window');
      expect(rows.map(said)).toEqual([
        { key: 'scenes/Boss.scene.json', label: 'Boss', detail: undefined, disabled: false },
        { key: 'scenes/old/Boss.scene.json', label: 'Boss', detail: 'old', disabled: false },
      ]);
    });

    it('does not offer a shadowed file under the name of the file that wins its id', () => {
      const rows = rowsIn(open(COPY, A)(), 'Open in New Window');
      expect(rows.map((entry) => entry.key)).toEqual(['scenes/Boss copy.scene.json']);
    });
  });

  describe('the start scene', () => {
    /** What each row of a submenu says beside its name. */
    const details = (menu: () => MenuEntry[], label = 'Open Scene') => rowsIn(menu(), label).map((entry) => entry.detail);

    it('says so on its row', () => {
      expect(details(open(HOMONYMS, A, A))).toEqual([undefined, 'start', 'old']);
    });

    it('is the file that wins the start id, never a shadowed copy carrying it', () => {
      expect(details(open(COPY, A, B))).toEqual(['start', 'duplicate id', undefined]);
    });

    it('is said nowhere when the start id names no file', () => {
      expect(details(open(HOMONYMS, A, GONE))).toEqual([undefined, undefined, 'old']);
    });

    it('comes after the folder on one row', () => {
      expect(details(open(BOTH, A, D))).toEqual([undefined, undefined, 'old · start', 'old · duplicate id']);
    });

    it('is said in Open in New Window ▸ too', () => {
      expect(details(open(HOMONYMS, A, D), 'Open in New Window')).toEqual([undefined, 'old · start']);
    });
  });

  describe('Set as Start Scene', () => {
    // The verdict and the check are the command's: it refuses the start scene
    // itself, and says it is on there.
    it.each([
      ['is checked and greyed on the start scene', A, A, { checked: true, disabled: true }],
      ['is offered while another scene is the start one', A, B, { checked: false, disabled: false }],
      ['is offered when the start id names no file', A, GONE, { checked: false, disabled: false }],
      ['is greyed when the window names no scene', GONE, A, { checked: false, disabled: true }],
    ])('%s', (_, sceneId, startScene, expected) => {
      const entry = row(open(HOMONYMS, sceneId, startScene)(), 'Set as Start Scene');
      expect({ checked: entry.checked, disabled: entry.disabled }).toEqual(expected);
    });

    it("makes the window's scene the start scene", () => {
      const setStartSceneCall = vi.fn(async (_sceneId: string) => ({ project: startingOn(A), scenes: HOMONYMS, refusedScenes: [] }));
      vi.spyOn(services.host.project, 'setStartScene').mockImplementation(setStartSceneCall);

      row(open(HOMONYMS, A, B)(), 'Set as Start Scene').onSelect?.();
      expect(setStartSceneCall.mock.calls).toEqual([['a']]);
    });
  });
});

describe('a Hierarchy row', () => {
  const PREFAB = fixedId('asset', 'crate');
  let plain: EntityId;
  let chair: EntityId;
  let crate: EntityId;
  let produced: EntityId;

  beforeEach(() => {
    const inside = samples.boxEntity();
    seedDocuments(services.assets, prefabKind, new Map([[PREFAB, { ...prefabWith('Crate', [inside], inside.entity.id), id: PREFAB }]]));
    const cube = samples.boxEntity();
    const model = createModelEntity(fixedId('asset', 'chair-model'), 'Chair');
    const instance = createEntity('Crate', [createPrefabInstance(PREFAB)]);
    plain = cube.entity.id;
    chair = model.entity.id;
    crate = instance.entity.id;
    produced = instancedId(crate, inside.entity.id);
    services.documents.load(sceneWith([cube, model, instance]));
  });

  /** The menu a right-click on `row` opens, with `selected` selected: the row last, as the panel builds it. */
  function rightClick(clicked: EntityId, selected: readonly EntityId[] = [clicked]): MenuEntry[] {
    const targets = selected.includes(clicked) ? [...selected.filter((id) => id !== clicked), clicked] : [clicked];
    return buildMenu(registries, HIERARCHY_ROW_MENU, contextFor(registries, services, targets));
  }

  it('on a plain entity', () => {
    expect(read(rightClick(plain))).toEqual(['Rename', 'Duplicate ⌘D', 'Delete ⌫', '─', 'Create Prefab…']);
  });

  it('on a model that still draws its whole file', () => {
    expect(read(rightClick(chair))).toEqual(['Rename', 'Duplicate ⌘D', 'Delete ⌫', '─', 'Unpack Model', '─', 'Create Prefab…']);
  });

  it('on a prefab instance', () => {
    expect(read(rightClick(crate))).toEqual([
      'Rename',
      'Duplicate ⌘D',
      'Delete ⌫',
      '─',
      'Select All Instances (1)',
      'Show Prefab in Project',
      '─',
      'Apply Overrides to Prefab (greyed)',
      'Revert All Overrides (greyed)',
      'Unpack Prefab',
      'Create Prefab…',
    ]);
  });

  it('on an entity a prefab produced', () => {
    expect(read(rightClick(produced))).toEqual([
      'Rename',
      'Revert to Prefab',
      '─',
      'Select Prefab Instance',
      'Show Prefab in Project',
    ]);
  });

  it('during Play: the model row kept, greyed, saying why', () => {
    services.play.play();
    expect(read(rightClick(chair))).toEqual([
      'Rename (greyed) · Stop to edit',
      'Duplicate ⌘D (greyed) · Stop to edit',
      'Delete ⌫ (greyed) · Stop to edit',
      '─',
      'Unpack Model (greyed) · Stop to edit',
      '─',
      'Create Prefab… (greyed) · Stop to edit',
    ]);
  });

  it('asks about the row clicked, even when it is not the selection’s primary', () => {
    // The instance picked last, the plain cube right-clicked: the cube's menu,
    // its rows acting on both.
    expect(read(rightClick(plain, [plain, crate]))).toEqual([
      'Rename (greyed)',
      'Duplicate 2 Objects ⌘D',
      'Delete 2 Objects ⌫',
      '─',
      'Create Prefab… (greyed)',
    ]);
  });

  it('shows the prefab and selects the instance from what it produced', () => {
    const menu = rightClick(produced);
    row(menu, 'Show Prefab in Project').onSelect?.();
    row(menu, 'Select Prefab Instance').onSelect?.();
    expect(services.documents.selection().ids).toEqual([crate]);
  });

  it('greys Show Prefab in Project when the prefab is gone', () => {
    seedDocuments(services.assets, prefabKind, new Map());
    expect(row(rightClick(crate), 'Show Prefab in Project').disabled).toBe(true);
  });
});

import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSET_META_VERSION,
  activateCore,
  assertDefined,
  assetKindForFile,
  createAssetId,
  createEmptyScene,
  createNewScene,
  createStarterScene,
  decodeAssetMeta,
  decodeScene,
  defaultSettings,
  documentsOf,
  emptyManifest,
  insertEntity,
  serializeScene,
  unwrap,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetSettings,
  type EntityTemplate,
  type Libraries,
  type SceneDoc,
  createEntity,
  fixedId,
  hasComponent,
  noOverrides,
  readSettings,
  removeSubtree,
  renderingShadows,
  writeSettings,
} from '@three-studio/core';
import {
  EDIT_MENU,
  HIERARCHY_ROW_MENU,
  WINDOW_MENU,
  activateEditor,
  buildMenu,
  createEditorRegistries,
  defineCommand,
  type EditorRegistries,
  type EditorServices,
} from '@three-studio/editor';
import { callHost, listenHost } from '@three-studio/host-api';
import { createProject, type BackendRegistries, type GameAsset, type GameBundle, type GameScene } from '@three-studio/project';
import type { MenuEntry } from '@three-studio/ui';
import { AssetCache, Game, NULL_ASSET_RESOLVER, StudioTime, World, activateRuntime, loadBundles } from '@three-studio/runtime';
import { createElement, isValidElement, type ReactNode } from 'react';
import { Color, Group, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { builtInRegistries as backendRegistries } from '../apps/desktop/test/registries';
import { readBuild, readManifest } from '../apps/player/src/manifest';
import { contextFor, currentContext } from '../packages/editor/src/commands/command';
import { addEntity } from '../packages/editor/src/commands/sceneCommands';
import { startServices } from '../packages/editor/src/services/startServices';
import { contributedStores, watchServices } from '../packages/editor/src/services/services';
import { paletteEntries } from '../packages/editor/src/shell/palette';
import { PanelContext, panelOptions } from '../packages/editor/src/shell/panel';
import { commandSnapshot, toolbarItems } from '../packages/editor/src/shell/toolbars';
import { builtInRegistries, sampledRegistries } from '../packages/editor/test/registries';
import { editViewOf, played } from '../packages/editor/test/editRig';
import { CENTRE, RECT } from '../packages/editor/test/overlayRig';
import { Picker } from '../packages/editor/src/viewport/Picker';
import { GameOverlays } from '../packages/editor/src/viewport/worldOverlays';
import { viewState } from '../packages/editor/src/viewport/viewState';
import { StageContext } from '../packages/editor/src/panels/stage';
import { ServicesContext } from '../packages/editor/src/servicesContext';
import { assetsHost, captureConsole, testHost, testServices } from '../packages/editor/test/services';
import { held, sceneWith } from '../packages/core/test/fixtures';
import { sceneRows } from '../packages/editor/src/inspector/scenePane';
import { buildRows } from '../packages/editor/src/panels/hierarchyRows';
import {
  decorateRow,
  rowButtonLabel,
  rowButtonResting,
  type DecorationContext,
} from '../packages/editor/src/panels/hierarchyContributions';
import {
  BrushOptions,
  PROBE_MENU,
  activate,
  brush,
  flag,
  lockButton,
  lockRow,
  openShelf,
  ping,
  probeService,
  ProbeStage,
  ProbeStatus,
  probeOverlay,
  probePanel,
  shelfDialog,
  toggleProbeOverlay,
  writeHello,
} from './probe/editor';
import { activate as activateProbeBackend } from './probe/backend';
import { noteWritten, pickShelf, shelfRead, writeNote } from './probe/host-api';
import {
  activate as activateProbeCore,
  probeCueKind,
  probeBuoyType,
  probeDuskType,
  probeLevel,
  probeMarks,
  probeNoteKind,
  probeRehearsal,
  probeSignType,
  probeTapeKind,
  type ProbeSign,
} from './probe/core';
import { probeNoteView } from './probe/editor';
import { activate as activateProbeRuntime } from './probe/runtime';
import { placeAsset } from '../packages/editor/src/commands/placeEntity';
import { deriveRows } from '../packages/editor/src/inspector/derivePane';
import { assetFace } from '../packages/editor/src/panels/project/face';
import { selectSelection } from '../packages/editor/src/services/documents';
import { seed } from '../packages/editor/test/services';
import { specifiersIn } from './specifiers';
import { commandLine } from './samples/commandLine';
import { openStudio } from './studio';
import { shownDialog } from '../packages/editor/src/shell/DialogHost';
import { Contained } from '../packages/editor/src/shell/Contained';
import { settingRow } from '../packages/editor/src/shell/SettingsDialog';
import { draftOf } from '../packages/editor/src/settings/draft';
import { settingsPages } from '../packages/editor/src/settings/pages';

/*
 * What a module adds to the editor, with no kernel edit: the probe in
 * `test/probe/` registers into each contribution point, and each test below
 * reads it back where the kernel's own contributions are read.
 */

/** A window's registries as a root fills them: the kernel's, then the probe's. */
function withProbe(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  activateRuntime(registries);
  activateEditor(registries);
  // Each part after the kernel's of its layer, as a root activates a module.
  activateProbeCore(registries);
  activateProbeRuntime(registries);
  activate(registries);
  return registries;
}

/** A note that says this, and names no tape. */
const saying = (text: string) => ({ text, tapeId: null });

/** An asset as the project lists it, its file at this path. */
function entryOf(id: AssetId, path: string, settings: AssetSettings): AssetEntry {
  const [, folder = '', file = ''] = path.split('/');
  const [name = ''] = file.split('.');
  return { id, name, kind: settings.kind, path, folder, sizeBytes: 1, modifiedAt: 1, importedAt: 1, hash: 'h', settings, importedPath: null };
}

/** What the probe's service holds in a window. */
const probeIn = (services: EditorServices) => probeService.of(services).store.getState();

/** The main's registries as its root fills them: the kernel's, then the probe's core and backend parts. */
function mainWithProbe(): BackendRegistries {
  const registries = backendRegistries();
  activateProbeCore(registries);
  activateProbeBackend(registries);
  return registries;
}

/** The kernel's registries with one more command beside them, as a module that clashes would register it. */
function withCommand(keys: readonly string[]): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  activateRuntime(registries);
  activateEditor(registries);
  registries.commands.register(
    defineCommand({ id: fixedId('command', 'test.clash'), label: () => 'Clash', keys, can: () => true, run: () => {} }),
  );
  return registries;
}

describe('the probe', () => {
  it('imports the entry points a module may use, and nothing deeper', () => {
    const source = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
    // three is the API's own: a tool draws with it, the engine being three's.
    // `./core` and `./host-api` are the probe's own parts, which a module
    // imports as `@three-studio/<id>/core`.
    const allowed = {
      core: ['@three-studio/core'],
      'host-api': ['@three-studio/core', '@three-studio/host-api'],
      runtime: ['@three-studio/core', '@three-studio/runtime', 'three/webgpu', './core'],
      editor: ['@three-studio/core', '@three-studio/host-api', '@three-studio/editor', 'lucide-react', 'react', 'three/webgpu', 'zustand', './core', './host-api', './runtime'],
      backend: ['@three-studio/core', '@three-studio/project', 'node:fs/promises', 'node:path', './core', './host-api'],
    };
    for (const [part, entries] of Object.entries(allowed)) {
      for (const specifier of specifiersIn(source(`./probe/${part}.ts`))) expect(entries, `${part}: ${specifier}`).toContain(specifier);
    }
  });
});

describe('a module command', () => {
  it('is listed by the palette, after the kernel’s', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const listed = paletteEntries(registries, currentContext(registries, services)).map((entry) => entry.id);

    const kernel = builtInRegistries();
    const alone = paletteEntries(kernel, currentContext(kernel, testServices({ registries: kernel })));
    expect(listed).toEqual([...alone.map((entry) => entry.id), 'probe.ping', 'probe.flag', 'probe.toggleOverlay', 'probe.lock', 'probe.writeHello', 'probe.openShelf']);
  });

  it('runs on the key it declares, through the window’s table, counted in its own state', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const binding = services.shortcuts.bindingOf({ key: 'F7', shiftKey: false, metaKey: false, ctrlKey: false });
    expect(binding).toBe('F7');

    // What `useShortcuts` does with a press: the binding's command, by id, from the registry.
    const id = binding === null ? null : services.shortcuts.commandForBinding(binding);
    expect(id).toBe('probe.ping');
    const command = id === null ? undefined : registries.commands.get(id);
    command?.run(currentContext(registries, services));

    expect(probeIn(services).pings).toBe(1);
    // The state is the window's: another window's probe has pinged nothing.
    expect(probeIn(testServices({ registries })).pings).toBe(0);
    expect(services.shortcuts.hint(ping.id)).toBe('F7');
  });

  it('is refused by name when its id is taken', () => {
    const registries = withProbe();
    expect(() => registries.commands.register(ping)).toThrow('The command "probe.ping" is already registered.');
  });
});

describe('a module command’s keys', () => {
  it('refuse the window when they claim a kernel key, naming both commands', () => {
    const registries = withCommand(['Mod+Z']);
    expect(() => testServices({ registries })).toThrow('The key "Mod+Z" is claimed by both "undo" and "test.clash".');
  });

  it('refuse the window when they name a key no press makes', () => {
    const registries = withCommand(['Ctrl+K']);
    expect(() => testServices({ registries })).toThrow(
      'The command "test.clash" declares the key "Ctrl+K", which no key press makes.',
    );
  });

  it('are checked on both platforms, whichever the window runs on', () => {
    const registries = createEditorRegistries();
    activateCore(registries);
    activateRuntime(registries);
    activateEditor(registries);
    registries.commands.register(
      defineCommand({
        id: fixedId('command', 'test.macOnly'),
        label: () => 'Mac only',
        keys: ['Mod+K'],
        macKeys: ['Backspace'],
        can: () => true,
        run: () => {},
      }),
    );
    const windows = testHost({}, { platform: 'win32' }).bridge;
    expect(() => testServices({ registries, host: windows })).toThrow(
      'The key "Backspace" is claimed by both "delete" and "test.macOnly".',
    );
  });
});

describe('a module’s dialog', () => {
  it('is handed over whole by the command that opens it, and drawn contained, with the window’s services', () => {
    const registries = withProbe();
    const services = testServices({ registries });

    openShelf.run(currentContext(registries, services));

    const { dialog } = services.ui.store.getState();
    expect(dialog).toBe(shelfDialog);
    const element = shownDialog(dialog, services.ui.closeDialog);
    if (!isValidElement<{ contribution: unknown }>(element)) throw new Error('no element');
    expect(element.props.contribution).toEqual({ kind: 'dialog', id: 'probe.shelf' });
    expect(renderToStaticMarkup(createElement(ServicesContext.Provider, { value: services }, element))).toContain('No shelf yet');
  });
});

describe('a module’s menus', () => {
  const labels = (menu: readonly MenuEntry[]): string[] => menu.map((entry) => entry?.label ?? '─');

  it('puts its own menu in the bar, after Window', () => {
    const registries = withProbe();
    const bar = [...registries.menuBar.values()].sort((a, b) => a.order - b.order).map((menu) => menu.label);
    expect(bar).toEqual(['File', 'Edit', 'Add', 'Scene', 'Window', 'Probe']);

    const services = testServices({ registries });
    expect(labels(buildMenu(registries, PROBE_MENU, currentContext(registries, services)))).toEqual([
      'Probe: Ping',
      'Probe: Flag',
    ]);
  });

  it('adds a section to a kernel menu, between two of the kernel’s, the kernel’s groups kept whole', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    expect(labels(buildMenu(registries, EDIT_MENU, currentContext(registries, services)))).toEqual([
      'Command Palette…',
      '─',
      'Undo',
      'Redo',
      'Keep Tuned Values',
      '─',
      'Probe: Ping',
      '─',
      'Duplicate',
      'Delete',
      'Group Selection',
      '─',
      'Project Settings…',
      'Three Studio Settings…',
    ]);
  });

  it('adds a section to a Hierarchy row, asked whether it applies', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const one = addEntity(services.documents, createEntity('One'));
    const two = addEntity(services.documents, createEntity('Two'));

    const row = (ids: readonly typeof one[]) => labels(buildMenu(registries, HIERARCHY_ROW_MENU, contextFor(registries, services, ids)));
    expect(row([one]).slice(-2)).toEqual(['─', 'Probe: Flag']);
    // Its condition refuses two rows: its section goes, and its separator with it.
    expect(row([one, two])).not.toContain('Probe: Flag');
    expect(row([one, two]).at(-1)).not.toBe('─');
  });

  it('says its state where a menu and the palette read it', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const flagRow = () => buildMenu(registries, PROBE_MENU, currentContext(registries, services)).find((entry) => entry?.label === 'Probe: Flag');
    expect(flagRow()?.checked).toBe(false);

    flagRow()?.onSelect?.();
    expect(probeIn(services).flagged).toBe(true);
    expect(flagRow()?.checked).toBe(true);
    const listed = paletteEntries(registries, currentContext(registries, services)).find((entry) => entry.id === flag.id);
    expect(listed?.checked).toBe(true);
  });
});

describe('a module’s toolbar items', () => {
  it('places a command’s button among the kernel’s, by order, and in the Project panel’s bar', () => {
    const registries = withProbe();
    expect(toolbarItems(registries, 'edit.view').map((item) => item.id)).toEqual([
      'gizmos',
      'grid',
      'probe.ping',
      'animate',
      'edit.stats',
    ]);
    expect(toolbarItems(registries, 'main.end').map((item) => item.id)).toEqual(['backend', 'layouts', 'probe.flag']);
    // Beside what else makes an asset, and in the palette as each is.
    const makes = ['newFolder', 'probe.writeHello'];
    expect(toolbarItems(registries, 'project.create').map((item) => item.id)).toEqual(makes);
    const listed = paletteEntries(registries, currentContext(registries, testServices({ registries }))).map((entry) => entry.id);
    expect(listed).toEqual(expect.arrayContaining(makes));
  });

  it('has its service listen to the window while it is mounted, and no longer', () => {
    const registries = sampledRegistries();
    activateProbeCore(registries);
    activate(registries);
    const services = testServices({ registries });
    expect(probeIn(services).listening).toBe(false);

    const stop = startServices(registries, services);
    expect(probeIn(services).listening).toBe(true);
    stop();
    expect(probeIn(services).listening).toBe(false);
  });

  it('shows its command’s answers on its button, which move when the command runs', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const snapshot = () => commandSnapshot(flag, currentContext(registries, services));
    const before = snapshot();
    expect(before).toBe(['Probe: Flag', true, false, false].join('\n'));

    // As the button follows the window: the state is the probe's service's, which
    // the kernel knows by its store alone.
    const asked = vi.fn();
    onTestFinished(watchServices(services, asked));
    flag.run(currentContext(registries, services));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(snapshot()).toBe(['Probe: Flag', true, false, true].join('\n'));
  });
});

describe('a module’s items in the status bar and over the stage', () => {
  it('puts its word before the engine’s version', () => {
    const end = toolbarItems(withProbe(), 'status.end');
    expect(end.map((item) => item.id)).toEqual(['probe.status', 'engineVersion']);
    expect(end[0]?.show).toEqual({ component: ProbeStatus });
  });

  it('puts its note over the stage after the capture hint, shown as the stage says', () => {
    const bottom = toolbarItems(withProbe(), 'stage.bottom');
    expect(bottom.map((item) => item.id)).toEqual(['captureHint', 'probe.stage']);
    const over = (playState: 'stopped' | 'playing') =>
      renderToStaticMarkup(
        createElement(
          StageContext.Provider,
          { value: { view: viewState({ playState, gameShown: true, gameHasKeys: false, gameHasMouse: false }), holdingScreen: false } },
          createElement(ProbeStage),
        ),
      );
    expect(over('stopped')).toBe('');
    expect(over('playing')).toBe('<span>Probe over the game</span>');
  });
});

describe('a module’s panel', () => {
  it('is listed in the Window menu after the kernel’s', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const rows = buildMenu(registries, WINDOW_MENU, currentContext(registries, services)).map((entry) => entry?.label ?? '─');
    expect(rows).toEqual(['Viewport', 'Hierarchy', 'Inspector', 'Project', 'Console', 'Probe', '─', 'Layouts']);
  });

  it('opens where its place says: in the Inspector’s group, else along the right edge', () => {
    expect(panelOptions(probePanel, (id) => id === 'inspector').position).toEqual({
      referencePanel: 'inspector',
      direction: 'within',
    });
    expect(panelOptions(probePanel, () => false)).toEqual({
      id: 'probe.panel',
      component: 'probe.panel',
      title: 'Probe',
      position: { direction: 'right' },
    });
  });

  it('reads whether its tab is on screen from `usePanel`, with no dock in its props', () => {
    const drawn = (visible: boolean) =>
      renderToStaticMarkup(createElement(PanelContext.Provider, { value: { visible } }, createElement(probePanel.component)));
    expect(drawn(true)).toBe('<p>Probe on screen</p>');
    expect(drawn(false)).toBe('<p>Probe hidden</p>');
  });
});

describe('a module’s viewport tool', () => {
  /** A pointer at `x` on the view, nothing held. */
  const at = (x: number) => ({
    clientX: x,
    clientY: 0,
    button: 0,
    buttons: 0,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    pressure: 0.5,
    pointerType: 'pen',
  });

  /** The brush on a surface whose hits are at the pointer's x, nothing past 100. */
  function brushOn() {
    const registries = withProbe();
    const services = testServices({ registries });
    const drawing = new Group();
    const camera = new PerspectiveCamera();
    const view = {
      camera,
      setGizmo: () => {},
      pick: () => null,
      hit: (pointer: { clientX: number }) =>
        pointer.clientX > 100
          ? null
          : { point: new Vector3(pointer.clientX, 0, 0), normal: new Vector3(0, 1, 0), entityId: null },
      drawing,
      services,
      registries,
    };
    return { services, drawing, handlers: brush.activate(view), registries };
  }

  it('is listed among the tools, after the kernel’s', () => {
    expect(withProbe().tools.values().map((tool) => tool.id)).toEqual(['select', 'translate', 'rotate', 'scale', 'probe.brush']);
  });

  it('draws its ring where the pointer meets the surface, hovering, and hides it off the surface', () => {
    const { drawing, handlers } = brushOn();
    const ring = drawing.children[0];

    handlers.move?.(at(30));
    expect(ring?.visible).toBe(true);
    expect(ring?.position.x).toBe(30);
    handlers.move?.(at(200));
    expect(ring?.visible).toBe(false);
  });

  it('makes one stroke from a press to its release, a point per move', () => {
    const { services, handlers } = brushOn();

    handlers.press?.(at(10));
    handlers.move?.(at(20));
    handlers.move?.(at(30));
    handlers.release?.(at(30), false);
    // A hover after the release adds nothing.
    handlers.move?.(at(40));

    expect(probeIn(services).strokes).toEqual([3]);
  });

  it('is picked by its key, by position, beside the kernel’s', () => {
    const services = testServices({ registries: withProbe() });
    expect(['KeyR', 'KeyT'].map((code) => services.shortcuts.toolForKey(code))).toEqual(['scale', 'probe.brush']);
  });

  it('shows its own options while it is the tool', () => {
    expect(brush.options).toBe(BrushOptions);
  });

  it('takes its ring away when it is left', () => {
    const { drawing, handlers } = brushOn();
    handlers.dispose?.();
    expect(drawing.children).toEqual([]);
  });
});

describe('a module’s overlay over the game', () => {
  /** A world running the window's registries: what the probe's overlay is drawn over. */
  async function running(registries: EditorRegistries): Promise<World> {
    const world = await World.play({
      time: new StudioTime(),
      document: createEmptyScene(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());
    return world;
  }

  it('is drawn over the game once its toggle, made from it, shows it', async () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const world = await running(registries);
    const overlays = new GameOverlays(registries.worldOverlays.values(), services.console);
    onTestFinished(() => overlays.dispose());
    const shown = () => services.viewport.store.getState().overlays;

    expect(overlays.draw(world, shown())).toBeNull();
    expect(toggleProbeOverlay.checked?.(currentContext(registries, services))).toBe(false);

    toggleProbeOverlay.run(currentContext(registries, services));
    expect(toggleProbeOverlay.checked?.(currentContext(registries, services))).toBe(true);
    expect([...shown()]).toEqual([probeOverlay.id]);
    const drawn = overlays.draw(world, shown());
    expect(drawn?.children.filter((root) => root.visible).map((root) => root.name)).toEqual(['Probe overlay']);
  });

  it('puts its toggle on the play bar, after the kernel’s Stats', () => {
    expect(toolbarItems(withProbe(), 'play.view').map((item) => item.id)).toEqual(['play.stats', 'probe.overlay']);
  });
});

describe('a module’s marks and buttons on the Hierarchy’s rows', () => {
  /** The rows of a scene holding a "Probe" and a "Lamp", and what the decorations read, in a window with the probe. */
  function hierarchy(registries: EditorRegistries) {
    const services = testServices({ registries });
    services.documents.load(sceneWith([createEntity('Probe'), createEntity('Lamp')]));
    const expanded = services.documents.expanded();
    const rows = buildRows(expanded, new Set(), '');
    const context: DecorationContext = { scene: expanded.scene, registries, services };
    const row = (name: string) => {
      const found = rows.find(({ entity }) => entity.name === name);
      if (found === undefined) throw new Error(`no row named ${name}`);
      return found;
    };
    return { services, context, row };
  }

  it('marks a row with its own problem, after the kernel’s decorations', () => {
    const registries = withProbe();
    const { context, row } = hierarchy(registries);
    const decorations = registries.hierarchyDecorations.values();

    expect(decorations.map(({ id }) => id)).toEqual(['prefabTint', 'brokenReferences', 'probe.decoration']);
    expect(decorateRow(decorations, row('Probe'), context)).toEqual({ problems: ['Probed'] });
    expect(decorateRow(decorations, row('Lamp'), context)).toBeNull();
  });

  it('adds a lock after the eye and the trash, kept in sight, shut, while its entity is locked', () => {
    const registries = withProbe();
    const { services, context, row } = hierarchy(registries);

    expect(registries.rowButtons.values().map(({ id }) => id)).toEqual(['visibility', 'delete', 'probe.lock']);
    expect(rowButtonResting(lockButton, row('Lamp'), context)).toBeNull();

    // What the Hierarchy asks its rows again for.
    const asked = vi.fn();
    for (const store of contributedStores(services)) onTestFinished(store.subscribe(asked));
    lockRow.run(contextFor(registries, services, [row('Lamp').entity.id]));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(rowButtonResting(lockButton, row('Lamp'), context)).toBe(lockButton.shows?.icon);
    expect(rowButtonLabel(lockButton, row('Lamp'), context)).toBe('Unlock');
    expect(rowButtonResting(lockButton, row('Probe'), context)).toBeNull();
  });

  it('a decoration that throws costs its own mark, said once; the others are drawn', () => {
    const registries = withProbe();
    registries.hierarchyDecorations.register({
      id: fixedId('hierarchyDecoration', 'probe.faulty'),
      decorate: () => {
        throw new Error('the probe fails on purpose');
      },
    });
    const { services, context, row } = hierarchy(registries);
    const lines = captureConsole(services.console);
    const decorations = registries.hierarchyDecorations.values();

    expect(decorateRow(decorations, row('Probe'), context)).toEqual({ problems: ['Probed'] });
    expect(decorateRow(decorations, row('Lamp'), context)).toBeNull();
    expect(lines().filter((line) => line.includes('probe.faulty'))).toHaveLength(1);
  });
});

describe('a module where a world runs', () => {
  const TAPE = createAssetId();

  /** A game whose one scene holds this sign, the tape a file its page serves, handed these bundles. */
  async function playing(sign: EntityTemplate, libraries: Libraries = new Map(), bundles?: ReadonlyMap<AssetKind, unknown>) {
    const registries = withProbe();
    const assets = new AssetCache(registries, {
      resolver: {
        url: (id) => (id === TAPE ? 'data:,two%20words' : null),
        settings: (id) => (id === TAPE ? probeTapeKind.create() : null),
      },
      idleBudgetBytes: 0,
    });
    const game = new Game({
      time: new StudioTime(),
      source: { read: () => Promise.reject(new Error('it has one scene')) },
      registries,
      libraries,
      bundles,
      assets,
      settings: noOverrides(),
    });
    onTestFinished(() => game.dispose());
    const fetched = vi.spyOn(globalThis, 'fetch');
    onTestFinished(() => fetched.mockRestore());

    await game.start('Entry', sceneWith([sign]));
    const world = assertDefined(game.world, 'the game’s world');
    return { game, world, assets, fetched, object: assertDefined(world.binder.getObject(sign.entity.id), 'the sign') };
  }

  it('has its files read by its own loader, held by its behaviour, and forgotten once nothing names them', async () => {
    const sign = createEntity('Sign', [{ ...probeSignType.create(), tapeId: TAPE }]);
    const { game, world, assets, fetched, object } = await playing(sign);

    await vi.waitFor(() => expect(object.userData['says']).toBe('two words'));
    game.update(0.5);
    expect(object.rotation.y).toBeCloseTo(0.5);
    // The scene that names it, and the sign: one file, read once.
    expect(assets.stats).toMatchObject({ entries: 1, held: 2 });
    expect(fetched).toHaveBeenCalledTimes(1);

    world.destroy(sign.entity.id);
    game.update(0);
    expect(assets.stats).toMatchObject({ entries: 1, held: 1 });
    game.dispose();
    expect(assets.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });

  it('reads its documents from the libraries its world was handed, and has the file one names held with the scene', async () => {
    const NOTE = createAssetId();
    const notes = new Map([held(probeNoteKind, new Map([[NOTE, { text: 'Listen', tapeId: TAPE }]]))]);
    const { assets, object } = await playing(createEntity('Sign', [{ ...probeSignType.create(), noteId: NOTE }]), notes);

    await vi.waitFor(() => expect(object.userData['says']).toBe('two words'));
    // The scene, which reaches the tape through the note, and the sign.
    expect(assets.stats).toMatchObject({ entries: 1, held: 2 });
  });

  it('reads the one file its kind ships as, loaded by its own part, from the bundles its world was handed', async () => {
    const CUE = createAssetId();
    const cues = `data:,${encodeURIComponent(JSON.stringify({ [CUE]: 'on stage' }))}`;
    const bundles = await loadBundles(withProbe(), { 'probe.cue': 'probe-cues.json' }, () => cues);

    const { object } = await playing(createEntity('Sign', [{ ...probeSignType.create(), cueId: CUE }]), new Map(), bundles);

    expect(object.userData['says']).toBe('on stage');
  });

  it('is what Play waits for: its window’s service hands the game its bundle, then refuses it', async () => {
    const CUE = createAssetId();
    const registries = withProbe();
    const services = testServices({ registries });
    const cue = entryOf(CUE, 'assets/probe-cues/Entrance.cue', probeCueKind.create());
    seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [cue] } });
    const served = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('on stage'));
    onTestFinished(() => served.mockRestore());
    // The probe's answer alone: the window's other services have none to give Play here.
    const asked = async () =>
      (await Promise.all(services.contributed.map((service) => service.beforePlay?.()))).filter((given) => given !== undefined);

    const [answer] = await asked();
    if (answer?.ok !== true) throw new Error('the probe refused');
    served.mockRestore();
    const sign = createEntity('Sign', [{ ...probeSignType.create(), cueId: CUE }]);
    const { object } = await playing(sign, new Map(), new Map([[answer.kind, answer.bundle]]));
    expect(object.userData['says']).toBe('on stage');

    flag.run(currentContext(registries, services));
    expect(await asked()).toEqual([{ ok: false, title: 'The probe is flagged', description: 'Take its flag off to play.' }]);
  });

  it('runs its behaviour at the order it declares, ahead of those it registered after', () => {
    const registries = sampledRegistries();
    activateProbeCore(registries);
    activateProbeRuntime(registries);
    expect(registries.behaviours.values().map(({ id }) => id)).toEqual(['probeSign', 'sample.runner', 'sample.beacon']);
  });
});

describe('a module that draws', () => {
  const buoy = createEntity('Buoy', [{ ...probeBuoyType.create(), color: '#0088ff', haze: 0.2 }]);
  buoy.entity.transform.position = [3, 2, 0];
  const scene = sceneWith([buoy]);

  /** The scene in a world of the window's, its edit view's or the game's, and how each is moved, emptied and drawn. */
  const VIEWS = {
    async 'the edit view'() {
      const registries = withProbe();
      const services = testServices({ registries });
      services.documents.load(scene);
      const { projection, follow } = editViewOf(registries, services);
      onTestFinished(() => projection.world.dispose());
      const edit = async (change: (draft: SceneDoc) => void) => {
        services.documents.mutate('Change', change);
        await follow();
      };
      return {
        world: projection.world,
        move: (x: number) => edit((draft) => void (assertDefined(draft.entities.get(buoy.entity.id), 'the buoy').transform.position = [x, 2, 0])),
        remove: () => edit((draft) => void removeSubtree(draft, buoy.entity.id)),
      };
    },
    async Play() {
      const registries = withProbe();
      const assets = new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 });
      const world = await played(scene, { registries, assets, libraries: new Map(), settings: noOverrides() });
      return {
        world,
        // As a script does: the object itself, never the document.
        move: async (x: number) => void assertDefined(world.binder.getObject(buoy.entity.id), 'the buoy').position.setX(x),
        remove: async () => {
          world.destroy(buoy.entity.id);
          world.frame(1 / 60);
        },
      };
    },
  };

  it.each(['the edit view', 'Play'] as const)('is drawn in %s with the ring that follows it and the fog it claims, all three gone with it', async (view) => {
    const { world, move, remove } = await VIEWS[view]();
    const ring = () => world.binder.root.getObjectByName('Probe wave');
    const under = () => ring()?.getWorldPosition(new Vector3()).toArray();

    world.prepareDraw();
    expect(world.scene.fog).toMatchObject({ density: 0.2, color: new Color('#0088ff') });
    expect(under()).toEqual([3, 0, 0]);

    await move(5);
    world.prepareDraw();
    expect(under()).toEqual([5, 0, 0]);

    // A click on the ring, seen from right above its edge, is one on the buoy.
    const above = new PerspectiveCamera();
    above.position.set(5.7, 1, 0);
    above.lookAt(5.7, 0, 0);
    above.updateMatrixWorld();
    expect(new Picker(world.binder).pick(CENTRE.x, CENTRE.y, RECT, above)).toBe(buoy.entity.id);

    await remove();
    world.prepareDraw();
    expect(ring()).toBeUndefined();
    expect(world.scene.fog).toBeNull();
  });
});

describe('a module’s type of which a scene draws one', () => {
  const dusk = (name: string, color: string): EntityTemplate => createEntity(name, [{ ...probeDuskType.create(), color }]);

  it('comes with every new scene, a project’s first and the others, after what the kernel’s parts start them with', () => {
    const registries = withProbe();
    for (const scene of [createStarterScene(registries), createNewScene(registries, 'Level')]) {
      expect(scene.rootOrder.map((id) => scene.entities.get(id)?.name).at(-1)).toBe('Dusk');
      expect(hasComponent(scene, assertDefined(scene.rootOrder.at(-1), 'its last entity'), probeDuskType.id)).toBe(true);
    }
    // A prefab's stage and a world start empty all the same.
    expect(createEmptyScene().entities.size).toBe(0);
  });

  it('is named by the Inspector with nothing selected, by the entity that holds the one drawn, or offered', () => {
    const registries = withProbe();
    const { documents } = testServices({ registries });
    const row = () => assertDefined(sceneRows(registries, documents).find(({ label }) => label === 'Probe Dusk'), 'its row');
    documents.load(sceneWith([createEntity('Hill')]));
    expect(row().title).toBe('Add');

    row().run();
    expect(row().title).toBe('Probe Dusk');
    documents.select([]);
    row().run();
    expect(documents.selection().entities().map(({ name }) => name)).toEqual(['Probe Dusk']);
  });

  it('is drawn behind the scene: the first of the Hierarchy that is shown, told when it is', async () => {
    const registries = withProbe();
    const [near, far] = [dusk('Near', '#ff0000'), dusk('Far', '#0000ff')];
    const assets = new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 });
    const world = await played(sceneWith([near, far]), { registries, assets, libraries: new Map(), settings: noOverrides() });
    /** The colour behind, and which of the two was told that it is there. */
    const behind = () => {
      world.prepareDraw();
      const told = [near, far].filter(({ entity: { id } }) => world.binder.getObject(id)?.children.some(({ userData }) => userData['behind']));
      return [world.scene.background, ...told.map(({ entity }) => entity.name)];
    };
    expect(behind()).toEqual([new Color('#ff0000'), 'Near']);

    world.destroy(near.entity.id);
    world.frame(1 / 60);
    expect(behind()).toEqual([new Color('#0000ff'), 'Far']);
  });
});

describe('a module’s settings', () => {
  const json = { 'probe.level': 7, 'probe.marks': ['a', 'b'], 'rendering.shadows': false };

  it('are read from a project’s settings by their handles, the kernel naming neither', () => {
    const { values, refused } = readSettings(withProbe(), 'project', json, ['settings']);
    expect(refused).toEqual([]);
    expect(values.get(probeLevel)).toBe(7);
    expect(values.get(probeMarks)).toEqual(['a', 'b']);
    expect(values.get(renderingShadows)).toBe(false);
  });

  it('stay exactly as found without the module’s core part, through a write of another setting', () => {
    const kernel = builtInRegistries();
    expect(readSettings(kernel, 'project', json, ['settings']).refused).toEqual([]);

    const written = writeSettings(kernel, 'project', json, { 'rendering.shadows': true });

    expect(written.ok).toBe(true);
    expect(JSON.stringify(written.ok ? written.value : null)).toBe(JSON.stringify({ 'probe.level': 7, 'probe.marks': ['a', 'b'] }));
  });

  it('are asked what their value names that the project lacks, which a check says in the setting’s own words', async () => {
    const { project, run } = await commandLine(mainWithProbe());
    expect((await run('check', project.path)).status).toBe(0);
    await project.setSettings({ [probeRehearsal.id]: fixedId('scene', 'cut') });

    const { status, printed } = await run('check', project.path);

    expect(status).toBe(1);
    expect(printed.join('\n')).toMatch(/cut.*as the one the probe rehearses/);
  });

  it('get a page after the kernel’s Rendering: the level a derived row, the marks the probe’s drawer, contained', () => {
    const pages = settingsPages(withProbe());
    expect(pages.map((page) => page.label)).toEqual(['Project', 'Rendering', 'Probe', 'Editor', 'Shortcuts']);

    const probe = pages.find((page) => page.label === 'Probe');
    const draft = draftOf({ project: noOverrides(), application: noOverrides() });
    const [level, marks] = probe?.rows ?? [];
    if (level === undefined || marks === undefined) throw new Error('no probe rows');
    expect(renderToStaticMarkup(createElement('div', null, settingRow(level, draft, () => undefined)))).toContain('Level');

    // The drawer throws; the row around it is contained, said in the Console
    // under its id, with no derived row to fall back on: a list has none.
    const element = settingRow(marks, draft, () => undefined);
    if (!isValidElement<{ contribution: unknown; fallback: unknown; children: ReactNode }>(element)) throw new Error('no element');
    expect(element.type).toBe(Contained);
    expect(element.props.contribution).toEqual({ kind: 'setting drawer', id: 'probe.marks' });
    expect(element.props.fallback).toBeNull();
    expect(() => renderToStaticMarkup(createElement('div', null, element.props.children))).toThrow('the probe fails on purpose');
  });
});

describe('a module’s asset kind', () => {
  const NOTE = createAssetId();
  const path = 'assets/probe-notes/Hello.probe-note.json';

  const note = (registries: EditorRegistries): AssetEntry => entryOf(NOTE, path, defaultSettings(registries, 'probe.note', path));

  /** A note's sidecar as the main writes one. */
  const sidecar = {
    version: ASSET_META_VERSION,
    id: NOTE,
    kind: 'probe.note',
    kindVersion: 1,
    importedAt: 1,
    hash: 'h',
    settings: { kind: 'probe.note', level: 3, words: 0 },
  };

  it('is listed after the kernel’s, and claims its double extension, which is another’s `.json` or nobody’s without it', () => {
    const registries = withProbe();
    expect(registries.assetKinds.values().map((kind) => kind.plural).slice(-3)).toEqual(['Probe notes', 'Probe tapes', 'Probe cues']);
    expect(assetKindForFile(registries, 'Hello.probe-note.json')).toBe('probe.note');
    expect(assetKindForFile(builtInRegistries(), 'Hello.probe-note.json')).not.toBe('probe.note');
  });

  it('decodes its sidecar, which a build without its core part reads as a kind it keeps as found', () => {
    const read = decodeAssetMeta(withProbe(), sidecar);
    expect(read.ok && read.value.known && read.value.meta.settings).toEqual({ kind: 'probe.note', level: 3, words: 0 });

    const kept = decodeAssetMeta(builtInRegistries(), sidecar);
    expect(kept.ok && !kept.value.known && kept.value.kind).toBe('probe.note');
  });

  it('derives its settings’ row from its schema', () => {
    const rows = deriveRows(probeNoteKind.settings, probeNoteKind.create()).entries;
    expect(rows.map((row) => ('path' in row ? row.path.join('.') : '|'))).toEqual(['level']);
  });

  it('files its library under a key of its own, and refuses at its place what is filed otherwise', () => {
    const registries = withProbe();
    const format = assertDefined(probeNoteKind.library, 'its format');
    expect(JSON.parse(writeDocument(registries, probeNoteKind, saying('hi')))).toEqual({ version: 1, note: saying('hi') });

    expect(format.decode(registries, { version: 1, note: saying('hi') }, NOTE)).toEqual({ ok: true, value: saying('hi') });
    const read = format.decode(registries, { version: 1, memo: saying('hi') }, NOTE);
    expect(read.ok ? [] : read.diagnostics.map(({ path }) => path.join('.'))).toEqual(['note', 'memo']);
  });

  it('has its library read, created and saved through the generic channels', async () => {
    const registries = withProbe();
    const host = assetsHost(
      () => ({ assets: [note(registries)], documents: { 'probe.note': { [NOTE]: writeDocument(registries, probeNoteKind, saying('hi')) } } }),
      (tell) => ({
        'assets:createDocument': (kind: string, _name: string, text: string, id: string) => tell({ documents: { [kind]: { [id]: text } } }),
        'assets:saveDocument': (kind: string, _path: string, text: string) => tell({ documents: { [kind]: { [NOTE]: text } } }),
      }),
    );
    const { assets } = testServices({ registries, host: host.bridge });

    await assets.refresh();
    expect(assets.library(probeNoteKind).documents.get(NOTE)).toEqual(saying('hi'));

    await assets.saveDocument(probeNoteKind, NOTE, saying('bye'));
    expect(assets.library(probeNoteKind).documents.get(NOTE)).toEqual(saying('bye'));
    expect(host.invoked).toContainEqual(['assets:saveDocument', ['probe.note', path, writeDocument(registries, probeNoteKind, saying('bye'))]]);

    const fresh = createAssetId();
    await assets.createDocument(probeNoteKind, 'Fresh', saying('new'), fresh);
    expect(host.invoked).toContainEqual(['assets:createDocument', ['probe.note', 'Fresh', writeDocument(registries, probeNoteKind, saying('new')), fresh, '']]);
    expect(assets.library(probeNoteKind).documents.get(fresh)).toEqual(saying('new'));
  });

  it('shows its icon and its level on its tile, and places an entity named after it, at a point or under a parent', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const asset = note(registries);
    seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [asset] } });

    const face = assetFace(registries.assetKindViews, services.console, asset);
    expect(face.detail).toBe('Level 3');
    expect(renderToStaticMarkup(face.picture)).toContain('<svg');

    const parent = createEntity('Shelf');
    services.documents.load(sceneWith([parent]));
    const placed = () => {
      const [id] = selectSelection(services.documents.store.getState());
      return assertDefined(services.documents.content().entities.get(assertDefined(id, 'the placed entity')), 'the placed entity');
    };

    placeAsset(registries.assetKindViews, currentContext(registries, services), NOTE, { point: [1, 2, 3] });
    expect(placed()).toMatchObject({ name: 'Hello', parent: null, transform: { position: [1, 2, 3] } });

    placeAsset(registries.assetKindViews, currentContext(registries, services), NOTE, { parent: parent.entity.id });
    expect(placed()).toMatchObject({ name: 'Hello', parent: parent.entity.id, transform: { position: [0, 0, 0] } });
  });

  it('a thumbnail that throws costs its own tile’s picture, contained under the kind’s id, with its icon to fall back on', () => {
    const registries = createEditorRegistries();
    activateCore(registries);
    activateRuntime(registries);
    activateEditor(registries);
    activateProbeCore(registries);
    registries.assetKindViews.register({
      ...probeNoteView,
      thumbnail: () => {
        throw new Error('the probe fails on purpose');
      },
    });
    const services = testServices({ registries });

    const { picture } = assetFace(registries.assetKindViews, services.console, note(registries));

    if (!isValidElement<{ contribution: unknown; fallback: ReactNode; children: ReactNode }>(picture)) throw new Error('no element');
    expect(picture.type).toBe(Contained);
    expect(picture.props.contribution).toEqual({ kind: 'asset kind', id: 'probe.note' });
    expect(renderToStaticMarkup(createElement('div', null, picture.props.fallback))).toContain('<svg');
    expect(() => renderToStaticMarkup(createElement('div', null, picture.props.children))).toThrow('the probe fails on purpose');
  });
});

describe('a module where projects are opened', () => {
  const HELLO = 'assets/probe-notes/Hello.probe-note.json';
  /** A new project in a folder of its own, and one note written as the Finder would drop it. */
  async function notebook(text: string) {
    const registries = mainWithProbe();
    const root = await mkdtemp(join(tmpdir(), 'studio-probe-'));
    const project = await createProject({ registries, onAssetsChanged: () => undefined }, 'Notebook', root);
    const write = (words: string) => writeFile(join(project.path, HELLO), writeDocument(registries, probeNoteKind, saying(words)));
    await write(text);
    return {
      registries,
      project,
      write,
      /** Puts a sign in the scene, which names these. */
      async sign(names: Partial<ProbeSign> = {}) {
        const { scenePath, sceneJson } = await project.load(null);
        const scene = unwrap(decodeScene(registries, sceneJson), scenePath);
        insertEntity(scene, createEntity('Sign', [{ ...probeSignType.create(), ...names }]));
        await project.saveScene(scenePath, serializeScene(registries, scene));
      },
      /** The game its files make, and its manifest as a player reads it, each file under its own name. */
      async saved(everyAsset = false) {
        const { project: file } = await project.load(null);
        const { uses, bundles, warnings, manifest } = await project.gameFromFiles({ scenes: [file.startScene], everyAsset });
        const places = { scene: ({ id }: GameScene) => `${id}.json`, asset: ({ entry }: GameAsset) => entry.path, bundle: ({ fileName }: GameBundle) => fileName };
        return { uses, bundles, warnings, build: readManifest(JSON.stringify(manifest(places))) };
      },
    };
  }

  it('is among what a game uses once its scene holds the module’s component, which is what a build picks modules by', async () => {
    const { sign, saved } = await notebook('named by nothing');
    expect([...(await saved()).uses.types]).not.toContain(probeSignType.id);

    await sign();

    expect([...(await saved()).uses.types]).toContain(probeSignType.id);
  });

  it('has what only a note’s file says asked of its part: as it is found, and again once the file changed', async () => {
    const { project, write } = await notebook('three short words');
    const settings = async () => (await project.listAssets()).manifest.assets.map((asset) => asset.settings);

    expect(await settings()).toEqual([{ kind: 'probe.note', level: 3, words: 3 }]);

    await project.setAssetSettings(HELLO, { kind: 'probe.note', level: 7, words: 3 });
    await write('and now there are six words');
    await project.rescan();
    // Counted again, and what its author chose kept.
    expect(await settings()).toEqual([{ kind: 'probe.note', level: 7, words: 6 }]);
  });

  it('ships its documents under its kind, read by a player with its core part, passed by without it', async () => {
    const { registries, saved } = await notebook('shipped');
    const { build } = await saved(true);
    expect(Object.keys(build.libraries)).toEqual(['probe.note']);

    expect([...documentsOf(readBuild(registries, build).libraries, probeNoteKind).values()]).toEqual([saying('shipped')]);
    expect([...readBuild(backendRegistries(), build).libraries.keys()]).toEqual([]);
  });

  it('ships the note a placed sign names and the tape that note names, and no other of either', async () => {
    const { registries, project, sign, saved } = await notebook('named by nothing');
    for (const name of ['Voice', 'Spare']) await writeFile(join(project.path, 'assets', 'probe-tapes', `${name}.tape`), name);
    const { manifest } = await project.listAssets();
    const voice = assertDefined(manifest.assets.find(({ name }) => name === 'Voice'), 'the tape').id;
    const NOTE = createAssetId();
    const listen = { text: 'Listen', tapeId: voice };
    await project.createDocument(probeNoteKind.id, 'Listen', writeDocument(registries, probeNoteKind, listen), NOTE);
    await sign({ noteId: NOTE });

    const { build } = await saved();

    expect([...documentsOf(readBuild(registries, build).libraries, probeNoteKind)]).toEqual([[NOTE, listen]]);
    expect(Object.keys(build.assets)).toEqual([voice]);
  });

  it('ships every cue in the one file of their kind once a sign names one, and reports what its part warned of', async () => {
    const { project, sign, saved } = await notebook('named by nothing');
    const cues = join(project.path, 'assets', 'probe-cues');
    await writeFile(join(cues, 'Blank.cue'), '\n');
    await writeFile(join(cues, 'Entrance.cue'), 'on stage\n');
    const { manifest } = await project.listAssets();
    const idOf = (name: string) => assertDefined(manifest.assets.find((asset) => asset.name === name), name).id;
    await sign({ cueId: idOf('Entrance') });

    const { warnings, build, bundles } = await saved();

    expect(warnings).toEqual(['assets/probe-cues/Blank.cue — says nothing']);
    expect(Object.keys(build.bundles)).toEqual(['probe.cue']);
    const { text } = assertDefined(bundles[0], 'the cues’ one file');
    expect(JSON.parse(text)).toEqual({ [idOf('Blank')]: '', [idOf('Entrance')]: 'on stage' });
    expect(build.assets).toEqual({});
  });
});

describe('a module’s channel', () => {
  /** A main with the probe's parts in it, and a window's services over its own client. */
  async function studio(folder: string | null = null) {
    const { path, told, openBridge } = await openStudio(mainWithProbe(), folder);
    const openWindow = async () => {
      const editor = withProbe();
      const { bridge } = openBridge();
      const services = testServices({ registries: editor, host: bridge });
      const heard: number[] = [];
      listenHost(bridge, noteWritten, (count) => heard.push(count));
      const shelves: number[] = [];
      listenHost(bridge, shelfRead, (count) => shelves.push(count));
      await services.assets.refresh();
      return { registries: editor, services, heard, shelves };
    };
    return { path, told, openWindow };
  }

  it('writes a note from one window, which every window lists and hears of', async () => {
    const { path, told, openWindow } = await studio();
    const first = await openWindow();
    const second = await openWindow();
    const notes = ({ services }: typeof first) =>
      services.assets.store.getState().manifest.assets.map(({ name, kind, path: at }) => ({ name, kind, path: at }));

    // Written in the folder its window has open.
    first.services.assets.setFolder('props');
    writeHello.run(currentContext(first.registries, first.services));

    await vi.waitFor(() => expect([first.heard, second.heard]).toEqual([[1], [1]]));
    const { number } = assertDefined(told.at(-1), 'the delta of the note');
    const hello = { name: 'Hello', kind: 'probe.note', path: 'assets/props/Hello.probe-note.json' };
    for (const window of [first, second]) {
      await window.services.assets.reached(number);
      expect(notes(window)).toEqual([hello]);
      expect([...window.services.assets.library(probeNoteKind).documents.values()]).toEqual([saying('Hello from the probe')]);
    }
    expect(await readFile(join(path, hello.path), 'utf8')).toBe(writeDocument(first.registries, probeNoteKind, saying('Hello from the probe')));

    // The count is the process's, whichever window asked.
    expect(await callHost(second.services.host, writeNote, 'Second', 'hi', '')).toBe('assets/probe-notes/Second.probe-note.json');
    await vi.waitFor(() => expect(first.heard).toEqual([1, 2]));
  });

  it('has the person pick a folder, and tells what it reads there to the window that asked alone', async () => {
    const shelf = await mkdtemp(join(tmpdir(), 'studio-shelf-'));
    await writeFile(join(shelf, 'one.txt'), '');
    await writeFile(join(shelf, 'two.txt'), '');
    const { openWindow } = await studio(shelf);
    const asking = await openWindow();
    const other = await openWindow();

    expect(await callHost(asking.services.host, pickShelf)).toBe(shelf);
    // Told to every window after it: once that is heard, the other would have heard the first.
    await callHost(asking.services.host, writeNote, 'After', 'hi', '');

    await vi.waitFor(() => expect([asking.heard, other.heard]).toEqual([[1], [1]]));
    expect([asking.shelves, other.shelves]).toEqual([[2], []]);
  });

  it('answers that no folder was picked when the picker is dismissed, and says nothing of one', async () => {
    const { openWindow } = await studio();
    const { services, shelves } = await openWindow();

    expect(await callHost(services.host, pickShelf)).toBeNull();
    expect(shelves).toEqual([]);
  });

  it('is refused by name when an argument is not one, before its handler runs', async () => {
    const { told, openWindow } = await studio();
    const { services, heard } = await openWindow();

    await expect(callHost(services.host, writeNote, '../../escaped', 'hi', '')).rejects.toThrow(
      'probe.writeNote: arguments refused\n[0]: expected a note\'s name, found "../../escaped"',
    );
    expect([told, heard]).toEqual([[], []]);
  });
});

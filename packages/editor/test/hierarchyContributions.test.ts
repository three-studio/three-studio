import {
  createEntity,
  createMeshComponent,
  createPrefabInstance,
  defaultSettings,
  emptyManifest,
  expandPrefabs,
  fixedId,
  versionRefusal,
  PREFAB_FORMAT_VERSION,
  type AssetEntry,
  type AssetId,
  type EntityId,
  type HierarchyDecorationId,
  type SceneDoc,
  prefabKind,
} from '@three-studio/core';
import { EyeOff } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { HierarchyPanel } from '../src/panels/HierarchyPanel';
import {
  KERNEL_DECORATIONS,
  decorateRow,
  deleteButton,
  rowButtonLabel,
  rowButtonResting,
  rowButtonTargets,
  visibilityButton,
  type DecorationContext,
  type HierarchyDecoration,
  type HierarchyRow,
} from '../src/panels/hierarchyContributions';
import { buildRows } from '../src/panels/hierarchyRows';
import { rowWindow } from '../src/panels/hierarchyWindow';
import { RegistriesContext } from '../src/registriesContext';
import type { EditorServices } from '../src/services/services';
import { ServicesContext } from '../src/servicesContext';
import { Selection } from '../src/state/selection';
import { sampledRegistries } from './registries';
import { captureConsole, seed, testServices, seedDocuments } from './services';

const registries = sampledRegistries();

const PREFAB = fixedId('asset', 'door');
const GONE_TEXTURE = fixedId('asset', 'gone-texture');
const OLD = fixedId('asset', 'old');
const OLD_PATH = 'assets/prefabs/Old.prefab.json';

/** An entry the project lists, as the main process's scan gives one. */
function entry(id: AssetId, path: string): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind: 'prefab',
    path,
    folder: 'prefabs',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, 'prefab', path),
    importedPath: null,
  };
}

/** Services whose project holds the door prefab and the refused old one, nothing else. */
function projectServices(): EditorServices {
  const services = testServices({ registries });
  seed(services.assets.store, {
    manifest: { ...emptyManifest(), assets: [entry(PREFAB, 'assets/prefabs/Door.prefab.json'), entry(OLD, OLD_PATH)] },
  });
  seedDocuments(
    services.assets,
    prefabKind,
    services.assets.library(prefabKind).documents,
    new Map([[OLD, { path: OLD_PATH, ...versionRefusal(PREFAB_FORMAT_VERSION - 1, PREFAB_FORMAT_VERSION) }]]),
  );
  return services;
}

/** Every row of a scene, expanded through the door prefab, by name. */
function rowsOf(scene: SceneDoc): { readonly rows: ReadonlyMap<string, HierarchyRow>; readonly expanded: SceneDoc } {
  const door = createEntity('Door Leaf');
  const expanded = expandPrefabs(registries, scene, new Map([[PREFAB, prefabWith('Door', [door], door.entity.id)]]));
  return {
    rows: new Map(buildRows(expanded, new Set(), '').map((row) => [row.entity.name, row])),
    expanded: expanded.scene,
  };
}

function rowNamed(rows: ReadonlyMap<string, HierarchyRow>, name: string): HierarchyRow {
  const row = rows.get(name);
  if (row === undefined) throw new Error(`no row named ${name}`);
  return row;
}

describe('the kernel’s decorations', () => {
  it('tint a row a prefab produced, and neither its host nor a plain row', () => {
    const services = projectServices();
    const { rows, expanded } = rowsOf(sceneWith([createEntity('Doorway', [createPrefabInstance(PREFAB)]), createEntity('Lamp')]));
    const context: DecorationContext = { scene: expanded, registries, services };

    expect(decorateRow(KERNEL_DECORATIONS, rowNamed(rows, 'Door Leaf'), context)?.tint).toBe('prefab');
    expect(decorateRow(KERNEL_DECORATIONS, rowNamed(rows, 'Doorway'), context)).toBeNull();
    expect(decorateRow(KERNEL_DECORATIONS, rowNamed(rows, 'Lamp'), context)).toBeNull();
  });

  it('say what one entity names that is gone, in order: missing assets, missing entities, a refused prefab', () => {
    const services = projectServices();
    const mesh = createMeshComponent('box');
    mesh.material.colorMap = GONE_TEXTURE;
    const broken = createEntity('Broken', [
      mesh,
      { ...samples.relayType.create(), targetId: fixedId('entity', 'gone') },
      createPrefabInstance(OLD),
    ]);
    const { rows, expanded } = rowsOf(sceneWith([broken, createEntity('Fine')]));
    const context: DecorationContext = { scene: expanded, registries, services };

    expect(decorateRow(KERNEL_DECORATIONS, rowNamed(rows, 'Broken'), context)?.problems).toEqual([
      `Not in this project: ${GONE_TEXTURE}`,
      'Its Relay names an entity this scene does not have',
      `Its prefab could not be read: ${OLD_PATH}`,
    ]);
    expect(decorateRow(KERNEL_DECORATIONS, rowNamed(rows, 'Fine'), context)).toBeNull();
  });
});

describe('decorations, merged', () => {
  const said = (id: HierarchyDecorationId, answer: { tint?: 'prefab'; problems?: readonly string[] } | null): HierarchyDecoration => ({
    id,
    decorate: () => answer,
  });

  it('in registration order: the first tint, every problem', () => {
    const services = projectServices();
    const { rows, expanded } = rowsOf(sceneWith([createEntity('Lamp')]));
    const context: DecorationContext = { scene: expanded, registries, services };
    const row = rowNamed(rows, 'Lamp');

    expect(
      decorateRow([said(fixedId('hierarchyDecoration', 'a'), { problems: ['one'] }), said(fixedId('hierarchyDecoration', 'b'), null), said(fixedId('hierarchyDecoration', 'c'), { tint: 'prefab', problems: ['two'] })], row, context),
    ).toEqual({ tint: 'prefab', problems: ['one', 'two'] });
  });

  it('skip one that throws, said once in the Console however many rows ask it', () => {
    const services = projectServices();
    const lines = captureConsole(services.console);
    const { rows, expanded } = rowsOf(sceneWith([createEntity('Lamp'), createEntity('Desk')]));
    const context: DecorationContext = { scene: expanded, registries, services };
    const faulty: HierarchyDecoration = {
      id: fixedId('hierarchyDecoration', 'faulty'),
      decorate: () => {
        throw new Error('broken on purpose');
      },
    };
    const decorations = [faulty, said(fixedId('hierarchyDecoration', 'after'), { problems: ['still here'] })];

    expect(decorateRow(decorations, rowNamed(rows, 'Lamp'), context)).toEqual({ problems: ['still here'] });
    expect(decorateRow(decorations, rowNamed(rows, 'Desk'), context)).toEqual({ problems: ['still here'] });
    expect(lines().filter((line) => line.includes('faulty'))).toHaveLength(1);
  });
});

describe('the kernel’s row buttons', () => {
  it('the eye says Hide or Show by the row, and keeps its shut eye in sight on a hidden entity', () => {
    const services = projectServices();
    const hidden = createEntity('Hidden');
    hidden.entity.visible = false;
    const { rows, expanded } = rowsOf(sceneWith([createEntity('Shown'), hidden]));
    const context: DecorationContext = { scene: expanded, registries, services };

    expect(rowButtonLabel(visibilityButton, rowNamed(rows, 'Shown'), context)).toBe('Hide');
    expect(rowButtonLabel(visibilityButton, rowNamed(rows, 'Hidden'), context)).toBe('Show');
    expect(rowButtonResting(visibilityButton, rowNamed(rows, 'Shown'), context)).toBeNull();
    expect(rowButtonResting(visibilityButton, rowNamed(rows, 'Hidden'), context)).toBe(EyeOff);
    expect(rowButtonResting(deleteButton, rowNamed(rows, 'Shown'), context)).toBeNull();
  });

  it('the trash acts on the selection holding the row, the eye on the row alone', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((name) => createEntity(name));
    if (a === undefined || b === undefined || c === undefined) throw new Error('three entities');
    const scene = sceneWith([a, b, c]);
    const selection = Selection.of([a.entity.id, b.entity.id], scene);

    expect(rowButtonTargets(deleteButton, b.entity.id, selection)).toEqual([a.entity.id, b.entity.id]);
    expect(rowButtonTargets(deleteButton, c.entity.id, selection)).toEqual([c.entity.id]);
    expect(rowButtonTargets(visibilityButton, b.entity.id, selection)).toEqual([b.entity.id]);
  });
});

describe('the Hierarchy panel', () => {
  it('over 4 000 rows, asks decorations and buttons for the window’s slice only', () => {
    const own = sampledRegistries();
    const asked: EntityId[] = [];
    const labelled: EntityId[] = [];
    own.hierarchyDecorations.register({
      id: fixedId('hierarchyDecoration', 'counting'),
      decorate: (row) => {
        asked.push(row.entity.id);
        return null;
      },
    });
    own.rowButtons.register({
      ...deleteButton,
      id: fixedId('rowButton', 'counting'),
      label: (row) => {
        labelled.push(row.entity.id);
        return 'Count';
      },
    });
    const services = testServices({ registries: own });
    services.documents.load(sceneWith(Array.from({ length: 4000 }, (_, n) => createEntity(`Entity ${n}`))));

    const markup = renderToStaticMarkup(
      createElement(
        RegistriesContext.Provider,
        { value: own },
        createElement(ServicesContext.Provider, { value: services }, createElement(HierarchyPanel)),
      ),
    );

    // Unmeasured, the list's height is none: the window is its first row and the overscan.
    const { last } = rowWindow(4000, 0, 0);
    expect(asked).toHaveLength(last);
    expect(labelled).toHaveLength(last);
    expect(markup.match(/data-entity-id=/g)).toHaveLength(last);
  });
});

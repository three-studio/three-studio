import {
  assertDefined,
  fixedId,
  modelFormat,
  modelKind,
  textureKind,
  type ModelSettings,
  type StagedFile,
  type TextureSettings,
} from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import type { PreviewFacts } from '../src/import/preview/facts';
import { modelFacts } from '../src/import/preview/ModelPreview';
import {
  applySettingsToKin,
  buildImportPlan,
  createRows,
  resetRow,
  summarise,
  updateRowSettings,
  type ImportRow,
} from '../src/import/plan';
import { deriveRows } from '../src/inspector/derivePane';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';
import * as samples from '../../../test/samples/core';

const kinds = builtInRegistries().assetKinds;

/*
 * What the dialog sends to the main process, and what it does not. Pure on
 * purpose: this is the part of the import that decides, and it is testable
 * without a window because nothing in it is a widget.
 */

const fbx = (over: Partial<Omit<ModelSettings, 'kind'>> = {}): ModelSettings => ({
  ...modelKind.create(),
  format: modelFormat('fbx'),
  ...over,
});

const model = (id: string, fileName = `${id}.fbx`): StagedFile => ({
  id,
  fileName,
  sourcePath: `/tmp/${fileName}`,
  sizeBytes: 10,
  importerId: fixedId('importer', 'model.fbx'),
  kind: 'model',
  formatLabel: 'FBX',
  settings: fbx(),
  conflict: null,
  companions: [],
});

const texture = (id: string, encoding: 'sdr' | 'ultrahdr' = 'sdr'): StagedFile => ({
  id,
  fileName: `${id}.png`,
  sourcePath: `/tmp/${id}.png`,
  sizeBytes: 10,
  importerId: fixedId('importer', 'texture'),
  kind: 'texture',
  formatLabel: 'Texture',
  settings: { ...textureKind.create(), encoding },
  conflict: null,
  companions: [],
});

const unsupported = (id: string): StagedFile => ({
  id,
  fileName: `${id}.txt`,
  sourcePath: `/tmp/${id}.txt`,
  sizeBytes: 10,
  importerId: null,
  kind: null,
  formatLabel: '',
  settings: null,
  conflict: null,
  companions: [],
});

/** A file of the samples' kind, which says how many lines it has. */
const signal = (id: string, level: number, lines: number): StagedFile => ({
  id,
  fileName: `${id}.signal`,
  sourcePath: `/tmp/${id}.signal`,
  sizeBytes: 10,
  importerId: fixedId('importer', 'sample.signal'),
  kind: 'sample.signal',
  formatLabel: 'Signal',
  settings: { ...samples.signalKind.create(), level, lines },
  conflict: null,
  companions: [],
});

const ids = (rows: readonly ImportRow[]): string[] => rows.map((row) => row.file.id);

describe('what starts ticked', () => {
  it('takes everything an importer claims', () => {
    const rows = createRows([model('a'), texture('b')]);
    expect(rows.every((row) => row.included)).toBe(true);
  });

  it('leaves a file nothing imports out, and unticked', () => {
    const rows = createRows([unsupported('notes')]);
    expect(rows[0]?.included).toBe(false);
    expect(buildImportPlan(rows, '')).toEqual([]);
  });

  it('leaves bytes the project already has out, without hiding them', () => {
    // A second copy is allowed — it is the author's project — but it mints a
    // second id for one asset, so it should be a decision rather than a default.
    const duplicate = {
      ...model('a'),
      conflict: { kind: 'duplicate' as const, existingPath: 'assets/models/a.fbx', existingId: 'x' },
    };
    const rows = createRows([duplicate]);
    expect(rows[0]?.included).toBe(false);
    expect(ids(rows)).toEqual(['a']);
  });

  it('ticks a name collision, which renaming already handles', () => {
    const clash = {
      ...model('a'),
      conflict: { kind: 'name' as const, existingPath: 'assets/models/a.fbx' },
    };
    expect(createRows([clash])[0]?.included).toBe(true);
  });
});

describe('the plan', () => {
  it('carries only what was ticked, at the folder that was chosen', () => {
    const rows = createRows([model('a'), model('b'), unsupported('c')]);
    const without = rows.map((row) => (row.file.id === 'b' ? { ...row, included: false } : row));

    const plan = buildImportPlan(without, 'props/trees');
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ fileId: 'a', folder: 'props/trees', fileName: 'a.fbx' });
  });

  it('sends the settings as edited, not as staged', () => {
    const rows = createRows([model('a')]);
    const edited = updateRowSettings(rows, 'a', fbx({ scale: 0.01 }));
    expect(buildImportPlan(edited, '')[0]?.settings).toMatchObject({ scale: 0.01 });
  });
});

describe('the settings pane', () => {
  /*
   * What the pane hands back is a record its rows wrote into; the dialog decodes
   * it by the kind, and that is what the plan carries. A row is at the path its
   * field sits at — a format's own field inside `format`.
   */
  it('carries what a derived row wrote, decoded by the kind', () => {
    const rows = createRows([model('a')]);
    const staged = assertDefined(rows[0]?.settings, 'the staged settings');
    const derived = deriveRows(modelKind.settings, staged);
    const paths = derived.entries.flatMap((row) => ('path' in row ? [row.path.join('.')] : []));
    expect(paths).toContain('format.collisionMeshes');

    const written = { ...staged, format: { ...modelFormat('fbx'), collisionMeshes: 'keep' } };
    const decoded = modelKind.decode(written, []);
    if (!decoded.ok) throw new Error('the written settings did not decode');
    const plan = buildImportPlan(updateRowSettings(rows, 'a', decoded.value), '');
    expect(plan[0]?.settings).toMatchObject({ format: { kind: 'fbx', collisionMeshes: 'keep' } });

    // A control that wrote what the kind refuses is no edit.
    expect(modelKind.decode({ ...staged, scale: 'big' }, []).ok).toBe(false);
  });
});

describe('apply to all', () => {
  it('reaches every file of the same format and no others', () => {
    const rows = updateRowSettings(createRows([model('a'), model('b'), texture('c')]), 'a', fbx({ scale: 0.01 }));

    const applied = applySettingsToKin(kinds, rows, 'a');
    expect(applied[1]?.settings).toMatchObject({ scale: 0.01 });
    // A texture has none of a model's fields; copying across would be nonsense.
    expect(applied[2]?.settings).toMatchObject({ kind: 'texture' });
    expect(applied[2]?.settings).not.toHaveProperty('scale');
  });

  it("leaves alone what only a file's own bytes could say", () => {
    // The encoding was sniffed per file. Copying an Ultra HDR image's onto an
    // ordinary JPEG would tell a photograph it carries a gainmap, and the
    // loader would then refuse it.
    const rows = createRows([texture('sky', 'ultrahdr'), texture('brick', 'sdr')]);
    const sky: TextureSettings = { ...textureKind.create(), encoding: 'ultrahdr', colorSpace: 'linear' };
    const applied = applySettingsToKin(kinds, updateRowSettings(rows, 'sky', sky), 'sky');

    expect(applied[1]?.settings).toMatchObject({ colorSpace: 'linear', encoding: 'sdr' });
    expect(applied[0]?.settings).toMatchObject({ encoding: 'ultrahdr' });
  });

  it('asks a kind’s fields which only a file says, and names no kind', () => {
    const own = builtInRegistries();
    samples.activate(own);

    const applied = applySettingsToKin(own.assetKinds, createRows([signal('long', 3, 900), signal('short', 1, 4)]), 'long');

    expect(applied.map((row) => row.settings)).toEqual([
      { kind: 'sample.signal', level: 3, lines: 900 },
      { kind: 'sample.signal', level: 3, lines: 4 },
    ]);
  });

  it('does nothing when the row has nothing to give', () => {
    const rows = createRows([unsupported('notes'), model('a')]);
    expect(applySettingsToKin(kinds, rows, 'notes')).toEqual(rows);
  });
});

describe('reset', () => {
  it('goes back to what the session staged, not to a fresh factory', () => {
    // The staged settings are the only ones that ever saw the file: a texture's
    // encoding was read out of its bytes, and a factory cannot know it.
    const staged = texture('sky', 'ultrahdr');
    const rows = updateRowSettings(createRows([staged]), 'sky', { ...textureKind.create(), encoding: 'ultrahdr', colorSpace: 'linear' });

    expect(resetRow(rows, 'sky')[0]?.settings).toMatchObject({
      colorSpace: 'srgb',
      encoding: 'ultrahdr',
    });
  });
});

describe('the counts under the list', () => {
  it('separates what can be imported from what was chosen', () => {
    const rows = createRows([
      model('a'),
      { ...model('b'), conflict: { kind: 'duplicate', existingPath: 'p', existingId: 'x' } },
      unsupported('c'),
    ]);

    expect(summarise(rows)).toEqual({
      included: 1,
      importable: 2,
      unsupported: 1,
      duplicates: 1,
    });
  });
});

describe('what the preview read', () => {
  const tree = modelFacts({ meshes: 2, triangles: 4800, materials: 1, animations: 0, size: [2746, 1000, 500] });

  it('says a model’s counts, then its bounds at the draft’s scale', () => {
    expect(tree.describe(fbx({ scale: 0.01 }))).toEqual([
      '2 meshes · 4.8k tris · 1 material',
      'bounds 2746 × 1000 × 500 → 27.5 m at ×0.01',
    ]);
  });

  it('offers Fit to 1 m, from the model’s bounds whatever its scale', () => {
    const [fit] = tree.actions ?? [];
    expect(fit?.label).toBe('Fit to 1 m');
    expect(fit?.apply(fbx({ scale: 3 }))).toMatchObject({ scale: 1 / 2746 });
    // Another kind's settings are left as they are.
    const png = { ...textureKind.create() };
    expect(fit?.apply(png)).toBe(png);
  });

  /** A window whose Import dialog holds one staged signal, and what a preview of it read: three lines. */
  async function previewing() {
    const registries = builtInRegistries();
    samples.activate(registries);
    const files = [signal('step', 1, 0)];
    const services = testServices({
      registries,
      host: testHost({ 'assets:openImport': { sessionId: 'session', files, folder: '' } }).bridge,
    });
    void services.import.open(['/tmp/step.signal']);
    await vi.waitFor(() => expect(services.import.store.getState().sessionId).toBe('session'));
    const facts: PreviewFacts = {
      describe: () => ['3 lines'],
      settle: (settings) => (settings.kind === 'sample.signal' ? { ...settings, lines: 3 } : settings),
    };
    services.import.setFacts(facts);
    return { service: services.import, facts };
  }

  it('settles what only the file says into its row once the preview has read it', async () => {
    const { service, facts } = await previewing();

    const { rows, facts: held } = service.store.getState();
    expect(held).toBe(facts);
    expect(rows[0]?.settings).toEqual({ kind: 'sample.signal', level: 1, lines: 3 });
  });

  it('keeps what the preview read when the row already selected is clicked again', async () => {
    const { service, facts } = await previewing();

    service.select(assertDefined(service.store.getState().selectedId, 'the row opened selected'));

    expect(service.store.getState().facts).toBe(facts);
  });
});

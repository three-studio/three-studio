import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  AssetImporter,
  assertDefined,
  fixedId,
  type ImportPlanItem,
  type ImportSessionState,
  type StagedFile,
  type TextReader,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { builtInRegistries } from './registries';

/** A chord: a signal made of the files it names, one a line, which come with it. */
class ChordImporter extends AssetImporter<ReturnType<typeof samples.signalKind.create>> {
  readonly id = fixedId('importer', 'test.chord');
  protected readonly definition = samples.signalKind;
  readonly directory = 'signals';
  readonly extensions = ['chord'];

  override async companions(fileName: string, read: TextReader): Promise<readonly string[]> {
    return ((await read(fileName)) ?? '').split('\n').filter((line) => line !== '');
  }
}

const registries = builtInRegistries();
samples.activate(registries);
registries.importers.register(new ChordImporter());
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * The buffer, and what it promises: nothing reaches the project until the
 * import is confirmed, and what the renderer may read is decided here rather
 * than by whatever path it asks for.
 *
 * Asked of the open project, as a window asks: it holds the imports a dialog is
 * deciding, and they go when it does.
 */

/** A new project, with no asset yet. */
async function project(): Promise<Project> {
  return createProject(host, 'Import', await mkdtemp(join(tmpdir(), 'studio-import-')));
}

async function sourceFolder(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-source-'));
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, name);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

/** Every file under `assets/`, so "nothing was written" can be asserted. */
async function assetFiles({ path }: Project): Promise<string[]> {
  const found: string[] = [];
  const walk = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(join(directory, entry.name), name);
      else found.push(name);
    }
  };
  await walk(join(path, ASSETS_DIR), '');
  return found.sort();
}

/** The settings a file was staged with: every one these tests stage has an importer. */
const settingsOf = (file: StagedFile): ImportPlanItem['settings'] =>
  assertDefined(file.settings, `the settings ${file.fileName} was staged with`);

/** What the dialog sends for these files when nothing was changed in it. */
const planFor = (files: readonly StagedFile[], folder = ''): ImportPlanItem[] =>
  files.map((file) => ({ fileId: file.id, folder, fileName: file.fileName, settings: settingsOf(file) }));

/** The one file an import staged. */
const only = ({ files }: ImportSessionState): StagedFile => assertDefined(files[0], 'the staged file');

/** Stages files and imports them as they were staged. */
async function importAll(target: Project, sources: readonly string[]): Promise<void> {
  const { sessionId, files } = await target.openImport(sources, '');
  await target.commitImport(sessionId, planFor(files));
}

describe('an import', () => {
  it('writes nothing to the project while it is open, nor when it is abandoned', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn', 'brick.png': 'pixels' });

    const { sessionId, files } = await target.openImport([join(sources, 'horn.signal'), join(sources, 'brick.png')], '');
    expect(files).toHaveLength(2);
    // The whole point of the buffer: abandoning here, or crashing here, leaves
    // the project exactly as it was — no staged copy, no temporary folder, no
    // half-written sidecar.
    expect(await assetFiles(target)).toEqual([]);

    target.cancelImport(sessionId);
    expect(await assetFiles(target)).toEqual([]);
  });

  it('copies the file and its sidecar only once it is confirmed', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn' });
    const { sessionId, files } = await target.openImport([join(sources, 'horn.signal')], '');

    const { imported } = await target.commitImport(sessionId, planFor(files));

    expect(imported).toHaveLength(1);
    const { assets } = (await target.listAssets()).manifest;
    expect(assets).toMatchObject([{ id: imported[0], name: 'horn', kind: 'sample.signal', path: 'assets/signals/horn.signal' }]);
    expect(await assetFiles(target)).toEqual(['signals/horn.signal', `signals/horn.signal${ASSET_META_SUFFIX}`]);

    // And the settings the dialog decided are what landed on disk.
    const meta: unknown = JSON.parse(
      await readFile(join(target.path, ASSETS_DIR, 'signals', `horn.signal${ASSET_META_SUFFIX}`), 'utf8'),
    );
    expect(meta).toMatchObject({ settings: samples.signalKind.create() });
  });

  it('honours the folder the plan names, not the importer default', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'brick.png': 'pixels' });
    const { sessionId, files } = await target.openImport([join(sources, 'brick.png')], 'props/walls');

    await target.commitImport(sessionId, planFor(files, 'props/walls'));
    expect(await assetFiles(target)).toContain('props/walls/brick.png');
  });

  it('writes what the author changed rather than what was staged', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn' });
    const state = await target.openImport([join(sources, 'horn.signal')], '');
    const staged = only(state);

    // The dialog's whole reason for being: a level too loud, corrected before
    // the asset exists rather than after it is in a scene.
    await target.commitImport(state.sessionId, [
      { fileId: staged.id, folder: '', fileName: staged.fileName, settings: { ...settingsOf(staged), level: 0.25 } },
    ]);

    expect((await target.listAssets()).manifest.assets[0]?.settings).toMatchObject({ kind: 'sample.signal', level: 0.25 });
  });

  it('refuses settings the plan made up rather than writing them to the sidecar', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn' });

    // A plan is whatever the renderer sent. The kind is the importer's, so the
    // file cannot be made to load as something it is not, and settings its
    // kind refuses are named: nothing of the file reaches the project.
    const commit = async (made: (staged: StagedFile) => ImportPlanItem['settings']) => {
      const state = await target.openImport([join(sources, 'horn.signal')], '');
      const staged = only(state);
      return target.commitImport(state.sessionId, [
        { fileId: staged.id, folder: '', fileName: staged.fileName, settings: made(staged) },
      ]);
    };
    await expect(commit(() => ({ kind: 'texture', level: 'enormous', evil: 'rm -rf' }))).rejects.toThrow(
      /settings\.kind: expected "sample\.signal", found "texture"/,
    );
    await expect(commit((staged) => ({ ...settingsOf(staged), level: 'enormous' }))).rejects.toThrow(/settings\.level/);
    expect(await assetFiles(target)).toEqual([]);
  });

  it('walks a dropped folder and skips what nothing imports', async () => {
    const target = await project();
    const sources = await sourceFolder({
      'horn.signal': 'a horn',
      'notes.txt': 'nothing',
      '.DS_Store': 'junk',
      'nested/dawn.chord': '',
    });

    const { files } = await target.openImport([sources], '');
    expect(files.map((file) => file.fileName).sort()).toEqual(['dawn.chord', 'horn.signal']);
  });

  it('says so when a file is named outright and nothing can import it', async () => {
    // Named, not swept up by a folder walk: the author meant this file, so the
    // answer is a row explaining why rather than a silent omission.
    const target = await project();
    const sources = await sourceFolder({ 'notes.txt': 'nothing' });

    expect(only(await target.openImport([join(sources, 'notes.txt')], ''))).toMatchObject({
      fileName: 'notes.txt',
      importerId: null,
      kind: null,
      settings: null,
    });
  });

  it('reports the bytes the project already has, without refusing them', async () => {
    const target = await project();
    const first = await sourceFolder({ 'horn.signal': 'a horn' });
    await importAll(target, [join(first, 'horn.signal')]);

    const again = await sourceFolder({ 'copy-of-horn.signal': 'a horn' });
    expect(only(await target.openImport([join(again, 'copy-of-horn.signal')], '')).conflict).toMatchObject({
      kind: 'duplicate',
      existingPath: 'assets/signals/horn.signal',
    });
  });

  it('reports a name already taken separately from identical bytes, and never overwrites the file there', async () => {
    const target = await project();
    const first = await sourceFolder({ 'horn.signal': 'a horn' });
    await importAll(target, [join(first, 'horn.signal')]);

    const other = await sourceFolder({ 'horn.signal': 'a different horn entirely' });
    const state = await target.openImport([join(other, 'horn.signal')], '');
    expect(only(state).conflict).toMatchObject({ kind: 'name', existingPath: 'assets/signals/horn.signal' });

    await target.commitImport(state.sessionId, planFor(state.files));
    expect(await assetFiles(target)).toContain('signals/horn-1.signal');
    expect(await readFile(join(target.path, ASSETS_DIR, 'signals', 'horn.signal'), 'utf8')).toBe('a horn');
  });

  it("brings a file's side files with it, into a folder of their own", async () => {
    const target = await project();
    const sources = await sourceFolder({ 'dawn.chord': 'low.txt\nhigh.png\n', 'low.txt': 'low', 'high.png': 'high' });
    const { sessionId, files } = await target.openImport([join(sources, 'dawn.chord')], '');
    expect(files.flatMap((file) => file.companions).sort()).toEqual(['high.png', 'low.txt']);

    await target.commitImport(sessionId, planFor(files));
    // A folder of its own, because the names come from inside the file: two
    // such imports side by side would otherwise overwrite each other's parts.
    expect(await assetFiles(target)).toEqual(
      expect.arrayContaining(['signals/dawn/dawn.chord', 'signals/dawn/low.txt', 'signals/dawn/high.png']),
    );
  });
});

describe('what a preview may read', () => {
  it('serves the staged file and the side files read out of it, and no other', async () => {
    const target = await project();
    const sources = await sourceFolder({
      'dawn.chord': 'low.txt\nhigh.png\n',
      'low.txt': 'low',
      'high.png': 'high',
      'secret.txt': 'private',
    });
    const state = await target.openImport([join(sources, 'dawn.chord')], '');
    const staged = only(state);
    const served = (relativePath: string, fileId = staged.id): string | null =>
      target.importFile(state.sessionId, fileId, relativePath);

    expect(served('dawn.chord')).toBe(join(sources, 'dawn.chord'));
    expect(served('high.png')).toBe(join(sources, 'high.png'));

    // Without this the scheme would be an arbitrary read of the whole machine,
    // reachable from anything running in the renderer. The first is in the same
    // folder, and still not ours to serve.
    expect(served('secret.txt')).toBeNull();
    expect(served('../../../etc/passwd')).toBeNull();
    expect(served('dawn.chord', 'not-a-file-id')).toBeNull();
    expect(target.importFile('not-an-import', staged.id, 'dawn.chord')).toBeNull();
  });

  it('serves nothing of an import that is over', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn' });
    const state = await target.openImport([join(sources, 'horn.signal')], '');

    target.cancelImport(state.sessionId);
    expect(target.importFile(state.sessionId, only(state).id, 'horn.signal')).toBeNull();
  });
});

describe('an import that is over', () => {
  /*
   * A dialog left open across a project close is an ordinary refusal and not a
   * crash, and a failed import ends like a finished one: left open, it went on
   * serving previews of files the author had walked away from.
   */

  it('refuses one the project does not hold', async () => {
    await expect((await project()).commitImport('never-existed', [])).rejects.toThrow('That import is no longer open.');
  });

  it('is spent when it succeeds, and by its cancel', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn' });
    const { sessionId, files } = await target.openImport([join(sources, 'horn.signal')], '');

    await target.commitImport(sessionId, planFor(files));
    expect(await assetFiles(target)).toContain('signals/horn.signal');
    // A second commit would be deciding collisions against a manifest one
    // import out of date.
    await expect(target.commitImport(sessionId, [])).rejects.toThrow('That import is no longer open.');

    const abandoned = await target.openImport([join(sources, 'horn.signal')], '');
    target.cancelImport(abandoned.sessionId);
    await expect(target.commitImport(abandoned.sessionId, [])).rejects.toThrow('That import is no longer open.');
  });

  it('is spent when it throws, which is the case that used to leak', async () => {
    const target = await project();
    const sources = await sourceFolder({ 'horn.signal': 'a horn' });
    const state = await target.openImport([join(sources, 'horn.signal')], '');
    const staged = only(state);

    await expect(
      target.commitImport(state.sessionId, [{ fileId: staged.id, folder: '', fileName: staged.fileName, settings: {} }]),
    ).rejects.toThrow();

    expect(await assetFiles(target)).toEqual([]);
    await expect(target.commitImport(state.sessionId, [])).rejects.toThrow('That import is no longer open.');
  });
});

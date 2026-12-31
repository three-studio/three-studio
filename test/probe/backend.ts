import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  combineDisposables,
  createAssetId,
  readDocument,
  unwrap,
  writeDocument,
  type CoreRegistries,
  type Disposable,
} from '@three-studio/core';
import {
  atomicWrite,
  resolveInside,
  serveChannel,
  type AssetKindBackend,
  type BackendHost,
  type BackendRegistries,
} from '@three-studio/project';
// Its own lower parts, as a module imports `@three-studio/<id>/core`.
import { probeCueKind, probeNoteKind } from './core';
import { noteWritten, pickShelf, shelfRead, writeNote } from './host-api';

/*
 * The probe's backend part, as a module writes it: what it does beside the
 * open project, in the main process, against the project package's entry point
 * alone — a channel of its own, what one of its kinds asks of a file, and the
 * one file another ships as.
 */

const counts = new WeakMap<BackendHost, { written: number }>();

/** What the probe keeps in the process: how many notes it wrote. Made at its first use, keyed by the host. */
function countOf(host: BackendHost): { written: number } {
  const known = counts.get(host);
  if (known !== undefined) return known;
  const made = { written: 0 };
  counts.set(host, made);
  return made;
}

/** What only a note's file says: how many words its text has. */
const noteBackend = (registries: CoreRegistries): AssetKindBackend => ({
  id: probeNoteKind.id,
  async settle(file, settings) {
    if (settings.kind !== 'probe.note') return settings;
    // A note holds no id, so whichever it is read under says the same.
    const { text } = unwrap(readDocument(registries, probeNoteKind, await readFile(file, 'utf8'), createAssetId()), file);
    return { ...settings, words: text.match(/\S+/g)?.length ?? 0 };
  },
});

/** The one file the cues ship as: what each says, by its id. One that says nothing ships all the same, and is warned of. */
const cueBackend: AssetKindBackend = {
  id: probeCueKind.id,
  async bundle(projectPath, assets) {
    if (assets.length === 0) return null;
    const cues = await Promise.all(
      assets.map(async ({ id, path }) => ({ id, path, says: (await readFile(join(projectPath, path), 'utf8')).trim() })),
    );
    return {
      fileName: 'probe-cues.json',
      text: JSON.stringify(Object.fromEntries(cues.map(({ id, says }) => [id, says]))),
      warnings: cues.filter(({ says }) => says === '').map(({ path }) => `${path} — says nothing`),
    };
  },
};

export function activate(registries: BackendRegistries): Disposable {
  return combineDisposables([
    registries.assetKindBackends.register(noteBackend(registries)),
    registries.assetKindBackends.register(cueBackend),
    registries.channels.register(
      serveChannel(writeNote, async ({ host }, name, text, folder) => {
        const project = host.project();
        const path = `assets/${folder === '' ? 'probe-notes' : folder}/${name}.probe-note.json`;
        const file = resolveInside(project.path, path);
        const contents = writeDocument(host.registries, probeNoteKind, { text, tapeId: null });
        // In its turn among whatever writes there: every window hears of the note.
        await project.writeAssets(async () => {
          await mkdir(dirname(file), { recursive: true });
          await atomicWrite(file, contents);
        });
        const count = countOf(host);
        count.written += 1;
        host.tell(noteWritten, count.written);
        return path;
      }),
    ),
    registries.channels.register(
      serveChannel(pickShelf, async ({ window }) => {
        const shelf = await window.pickFolder({ title: 'The probe’s shelf', defaultPath: null, action: 'Choose' });
        if (shelf !== null) window.tell(shelfRead, (await readdir(shelf)).length);
        return shelf;
      }),
    ),
  ]);
}

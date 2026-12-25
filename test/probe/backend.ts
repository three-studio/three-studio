import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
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
import { probeNoteKind } from './core';
import { noteWritten, writeNote } from './host-api';

/*
 * The probe's backend part, as a module writes it: what it does beside the
 * open project, in the main process, against the project package's entry point
 * alone — a channel of its own, and what its asset kind asks of a file.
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

export function activate(registries: BackendRegistries): Disposable {
  return combineDisposables([
    registries.assetKindBackends.register(noteBackend(registries)),
    registries.channels.register(
      serveChannel(writeNote, async ({ host }, name, text, folder) => {
        const project = host.project();
        const path = `assets/${folder === '' ? 'probe-notes' : folder}/${name}.probe-note.json`;
        const file = resolveInside(project.path, path);
        const contents = writeDocument(host.registries, probeNoteKind, { text, tape: null });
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
  ]);
}

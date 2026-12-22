import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { assertDefined, type Disposable } from '@three-studio/core';
import { atomicWrite, resolveInside, serveChannel, type BackendHost, type BackendRegistries } from '@three-studio/project';
// Its own lower parts, as a module imports `@three-studio/<id>/core`.
import { probeNoteKind } from './core';
import { noteWritten, writeNote } from './host-api';

/*
 * The probe's backend part, as a module writes it: what it does beside the
 * open project, in the main process, against the project package's entry point
 * alone.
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

export function activate(registries: BackendRegistries): Disposable {
  return registries.channels.register(
    serveChannel(writeNote, async ({ host }, name, text) => {
      const project = host.project();
      const path = `assets/probe-notes/${name}.probe-note.json`;
      const file = resolveInside(project.path, path);
      const contents = assertDefined(probeNoteKind.library, 'the notes’ library').write(host.registries, { text });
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
  );
}

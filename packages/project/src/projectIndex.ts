import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE_DIR, decodeJson, isRecord } from '@three-studio/core';
import { atomicWrite } from './atomicWrite';

/*
 * What a file held, last time it looked like this.
 *
 * Both scans of a project — the asset index's over `assets/`, `discoverScenes`
 * over `scenes/` — walk a directory and then open every file in it to read a few
 * bytes out of the front: an id, or a sidecar's settings. The walk is cheap and
 * the opening is not, and neither is the parsing: three thousand sidecars took
 * 284 ms before this, and a small fraction of that after.
 *
 * This turns that into a `stat` per file, which is one syscall with no data and
 * no parse behind it, plus a read for however many actually changed.
 *
 * **It never becomes a source of truth.** It answers "the bytes at this path
 * have not moved since I read them", and the value it hands back is what the
 * file said. Anything it does not know, or is unsure about, it declines, and
 * the caller does the real work — which is what makes it safe to throw away.
 * `.studio/` is declared disposable and is gitignored (`createProject` writes
 * `.studio/.gitignore` containing `*`), so a missing, truncated or hand-edited
 * index costs one slow scan and nothing else.
 */

/** Enough of a `stat` to tell whether a file is the one that was read. */
export interface Stamp {
  mtimeMs: number;
  size: number;
}

/** The stamp of a file, or `null` when there is no file there. */
export async function stampOf(file: string): Promise<Stamp | null> {
  try {
    const info = await stat(file);
    return { mtimeMs: info.mtimeMs, size: info.size };
  } catch {
    return null;
  }
}

/** Whether two stamps are of one version of a file; no file is no version. */
export function sameStamp(a: Stamp | null, b: Stamp): boolean {
  return a !== null && a.mtimeMs === b.mtimeMs && a.size === b.size;
}

/**
 * One remembered read. Short keys: there is one of these per file in the
 * project. Its value is JSON as the file held it, and as this file holds it:
 * whoever reuses it decodes it, as it would the file, since an index is a file
 * somebody may have edited.
 */
interface Entry {
  /** `mtimeMs`. */
  m: number;
  /** `size`. */
  s: number;
  /** What reading the file produced. */
  v: unknown;
}

interface IndexFile {
  /**
   * What produced these values — see `FileIndex.open`. A mismatch discards the
   * whole file rather than trusting a value some other build computed.
   */
  builtBy: string;
  entries: Record<string, Entry>;
}

export class FileIndex {
  /**
   * What the last scan left, and what the one under way has asked for so far.
   * Held in a `Map` rather than an object: a folder may be called `__proto__`.
   */
  private known = new Map<string, Entry>();
  private next = new Map<string, Entry>();
  private changed = false;

  private constructor(
    private readonly file: string,
    private readonly builtBy: string,
  ) {}

  /**
   * Reads `.studio/<name>`, or starts empty.
   *
   * @param builtBy Everything the cached values were derived from, beyond the
   *   file contents themselves — the app version, and any format version whose
   *   bump changes what a read produces. A value that is the file's own JSON,
   *   decoded at each reuse, changes with no build: only the shape of what is
   *   cached needs naming here.
   */
  static async open(projectPath: string, name: string, builtBy: string): Promise<FileIndex> {
    const index = new FileIndex(join(projectPath, CACHE_DIR, name), builtBy);
    let text: string;
    try {
      text = await readFile(index.file, 'utf8');
    } catch {
      return index; // Absent: read the files.
    }
    // Truncated, or written by a build that shaped it differently: the same
    // answer, read the files. An entry that is not one is left out alone.
    const parsed = decodeJson(text);
    if (!parsed.ok || !isRecord(parsed.value) || parsed.value['builtBy'] !== builtBy) return index;
    const entries = parsed.value['entries'];
    if (!isRecord(entries)) return index;
    for (const [path, entry] of Object.entries(entries)) {
      if (isRecord(entry) && typeof entry['m'] === 'number' && typeof entry['s'] === 'number') {
        index.known.set(path, { m: entry['m'], s: entry['s'], v: entry['v'] });
      }
    }
    return index;
  }

  /**
   * What the file at `path` held, if it still looks exactly as it did.
   *
   * Carries the entry forward on a hit, which is how the index stays the shape
   * of the project: whatever is not asked for during a scan is not written back,
   * so a deleted file leaves without anyone having to notice it went.
   */
  reuse(path: string, stamp: Stamp): unknown {
    const entry = this.next.get(path) ?? this.known.get(path);
    if (!entry || entry.m !== stamp.mtimeMs || entry.s !== stamp.size) return undefined;
    this.next.set(path, entry);
    return entry.v;
  }

  /** What the file at `path` held when it was last read, changed since or not. */
  last(path: string): unknown {
    return (this.next.get(path) ?? this.known.get(path))?.v;
  }

  /** Follows a file renamed: its time and its size go with it, so what was read of it does too. */
  move(from: string, to: string): void {
    const entry = this.next.get(from) ?? this.known.get(from);
    if (entry === undefined) return;
    this.next.delete(from);
    this.next.set(to, entry);
    this.changed = true;
  }

  /** Records what reading the file at `path` produced. */
  put(path: string, stamp: Stamp, value: unknown): void {
    this.next.set(path, { m: stamp.mtimeMs, s: stamp.size, v: value });
    this.changed = true;
  }

  /**
   * Writes the index back, and only when it says something new.
   *
   * A scan that found nothing changed writes nothing: the common case after the
   * first run is a rename, where one entry moves and the other thousands are
   * carried over untouched. Failure is swallowed — `.studio/` may be read-only,
   * or absent on a volume that will not make it — because a cache that cannot
   * be written is a slow scan, not a failed one.
   *
   * What it wrote is what the next scan through this index starts from, with
   * no file read again.
   *
   * Whole or not at all all the same: two processes may read one project, and a
   * reader must get one's index whole rather than the middle of the other's.
   */
  async save(): Promise<void> {
    const same = !this.changed && this.next.size === this.known.size;
    this.known = this.next;
    this.next = new Map();
    this.changed = false;
    if (same) return;

    const body: IndexFile = {
      builtBy: this.builtBy,
      entries: Object.fromEntries(this.known),
    };
    try {
      await mkdir(join(this.file, '..'), { recursive: true });
      await atomicWrite(this.file, JSON.stringify(body));
    } catch {
      // Swallowed here rather than in `atomicWrite`, for the reason above.
    }
  }
}

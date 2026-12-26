import { formatDiagnostics, type RefusedFile } from '@three-studio/core';
import type { ProjectRegistries } from '@three-studio/project';

/** What the root gives a command: what a project is opened with, and where its answer and what is said on the way go. */
export interface Terminal {
  readonly registries: ProjectRegistries;
  /** Where the player is looked for, in order (`ProjectHost.playerRoots`). */
  readonly playerRoots: readonly string[];
  /** The answer that was asked for, which another program may read: on stdout. */
  readonly print: (text: string) => void;
  /** The steps, the warnings and the refusals: on stderr, so that none ends up in that answer. */
  readonly say: (text: string) => void;
}

/** A fault as it is told. Its lines after the first are set back, so that a log shows where the next one begins. */
export function told(kind: 'Error' | 'Warning', text: string): string {
  return `${kind}: ${text.replaceAll('\n', '\n  ')}`;
}

/** Why something failed, in its own words. */
export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** A file this version could not read, and why. */
export function unread({ path, diagnostics }: RefusedFile): string {
  return formatDiagnostics(`${path} could not be read:`, diagnostics);
}

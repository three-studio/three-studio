import { formatDiagnostics, type RefusedFile } from '@three-studio/core';
import type { Project, ProjectRegistries } from '@three-studio/project';

/** A game built: what the command prints of it, and what it warns of. */
export interface Built {
  readonly profile: { readonly id: string; readonly name: string };
  readonly folder: string;
  readonly sceneCount: number;
  readonly assetCount: number;
  /** What weighs what, and why each module of the player is there: lines of their own. */
  readonly report: string;
  readonly warnings: readonly string[];
}

/** A build beside the list of files it was written with: whether they agree, and each path where they do not. */
export interface Compared {
  readonly ok: boolean;
  readonly missing: readonly string[];
  readonly changed: readonly string[];
  readonly unexpected: readonly string[];
}

/**
 * What builds a game, typed by what the commands ask of it: how one is built
 * belongs to a module, and the root alone names a module.
 */
export interface GameBuilder {
  /** @param to.profileId The active profile for `null`. */
  build(project: Project, to: { readonly profileId: string | null; readonly folder: string }, onStep: (step: string) => void): Promise<Built>;
  verify(folder: string): Promise<Compared>;
}

/** What the root gives a command: what a project is opened with, and where its answer and what is said on the way go. */
export interface Terminal {
  readonly registries: ProjectRegistries;
  /** Where the player is looked for, in order (`ProjectHost.playerRoots`). */
  readonly playerRoots: readonly string[];
  /** What `build` and `verify` call; `null` when no module that builds a game is there. */
  readonly builder: GameBuilder | null;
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

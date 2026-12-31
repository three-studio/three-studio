import { checked, checks, fixedId, orNull, recordDecoder } from '@three-studio/core';
import { noArguments, nothing, oneArgument } from '../channels';
import type { ContributedChannel, ContributedEvent } from '../contributed';
import { decodeExportProgress, decodeExportResult } from './result';

const text = checked(checks.string);

/**
 * A game built from the project's files, into a folder of this computer.
 *
 * No path a window names: a folder is picked in a dialog the main process
 * shows, remembered there by profile, and shown again by that profile.
 */
export const BUILD_CHANNELS = {
  /**
   * Produces a build from the active profile, into the folder this computer
   * remembers for it.
   *
   * **Which** profile is not a parameter, and that is the same decision as the
   * destination: a build should be reproducible from what is on disk. The
   * Package dialog writes the active one before it asks for this, so the choice
   * is already saved by the time the export runs — passing it again would let
   * the two disagree, with the dialog's copy winning over the file's.
   */
  run: { name: fixedId('channel', 'project-build.run'), args: noArguments(), reply: decodeExportResult },
  /**
   * Native folder picker for a profile's output folder, by the profile's id,
   * opened where the last one was. `null` when dismissed.
   *
   * The main process remembers the folder chosen, for the open project and this
   * profile, in the editor's data and never in the project: it is a path on
   * this computer. See `BuildProfile`.
   */
  chooseFolder: { name: fixedId('channel', 'project-build.chooseFolder'), args: oneArgument(text), reply: orNull(text) },
  /** The open project's output folders on this computer, by profile id. */
  folders: { name: fixedId('channel', 'project-build.folders'), args: noArguments(), reply: recordDecoder(checks.string, text) },
  /** Shows a profile's build in the OS file browser, its page selected. Refused when no folder is remembered for it. */
  reveal: { name: fixedId('channel', 'project-build.reveal'), args: oneArgument(text), reply: nothing },
} as const satisfies Record<string, ContributedChannel<readonly unknown[], unknown>>;

/** What a build tells the window that asked for it, and no other. */
export const BUILD_EVENTS = {
  progress: { name: fixedId('channel', 'project-build.progress'), decode: decodeExportProgress },
} as const satisfies Record<string, ContributedEvent<unknown>>;

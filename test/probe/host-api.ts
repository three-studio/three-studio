import { checked, checks, fixedId } from '@three-studio/core';
import { threeArguments, type ContributedChannel, type ContributedEvent } from '@three-studio/host-api';

/*
 * The probe's `host-api` part, as a module writes it: what its window and its
 * backend say to each other, defined once for both, against the entry points of
 * core and host-api alone. It activates nothing.
 */

/** A note's name is its file's: a letter first, then letters, digits, spaces or dashes, so it can name no other folder. */
const noteName = checked({
  expected: "a note's name",
  is: (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][\w -]*$/.test(value),
  standIn: '',
});

const text = checked(checks.string);

/** Writes a note into the project, by its name and its text, in a folder of its assets, `''` being its kind's own; answers its path. */
export const writeNote = {
  name: fixedId('channel', 'probe.writeNote'),
  args: threeArguments(noteName, text, text),
  reply: text,
} satisfies ContributedChannel<readonly [name: string, text: string, folder: string], string>;

/** A note was written, by any window: how many this run of the app wrote. */
export const noteWritten = {
  name: fixedId('channel', 'probe.noteWritten'),
  decode: checked(checks.number),
} satisfies ContributedEvent<number>;

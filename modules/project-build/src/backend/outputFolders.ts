import { checked, checks, RecordReader, recordDecoder, type DecodePath, type Decoded } from '@three-studio/core';
import type { AppData, AppDataFile } from '@three-studio/project';

/*
 * `output-folders.json`, in the app's data directory: the folder each build
 * profile of each project was last built into, on this computer.
 *
 * Not in the project, where it was a field of the profile: it is an absolute
 * path on the author's computer, and a project is a thing that gets shared.
 * By project path, since a project has no id — its recent entry and its
 * screenshot folder are kept by path for the same reason — then by profile id.
 *
 * Written by the main process alone, when the folder picker is answered. A
 * file not read starts over at the next choice: all it loses is where a
 * picker opens.
 */

/**
 * The folder each build profile of each project was last built into, on this
 * computer: by project path, since a project has no id, then by profile id.
 */
interface OutputFolders {
  projects: Record<string, Record<string, string>>;
}

const decodeProjectFolders = recordDecoder(checks.string, recordDecoder(checks.string, checked(checks.string)));

function decodeOutputFolders(value: unknown, path: DecodePath = []): Decoded<OutputFolders> {
  const folders = new RecordReader(value, path);
  return folders.done({ projects: folders.decode('projects', decodeProjectFolders) ?? {} });
}

const OUTPUT_FOLDERS_FILE: AppDataFile<OutputFolders> = {
  name: 'output-folders.json',
  version: 1,
  decode: decodeOutputFolders,
  empty: () => ({ projects: {} }),
};

/** A project's output folders, by profile id. */
export async function readOutputFolders(appData: AppData, projectPath: string): Promise<Record<string, string>> {
  return (await appData.read(OUTPUT_FOLDERS_FILE)).projects[projectPath] ?? {};
}

/** Remembers one profile's folder, leaving every other profile's and every other project's as found. */
export async function rememberOutputFolder(
  appData: AppData,
  projectPath: string,
  profileId: string,
  folder: string,
): Promise<void> {
  const { projects } = await appData.read(OUTPUT_FOLDERS_FILE);
  await appData.write(OUTPUT_FOLDERS_FILE, {
    projects: { ...projects, [projectPath]: { ...projects[projectPath], [profileId]: folder } },
  });
}

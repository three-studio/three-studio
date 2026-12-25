import { CHANNELS, contributedName, createStudioBridge } from '@three-studio/host-api';

/*
 * The editor's host, in memory, then the window: the page the editor's README
 * shows, put beside this as it is.
 *
 * It answers what a window asks as it opens with what `project.ts` wrote of its
 * project, and refuses by its name any call of the kernel's it was not given an
 * answer to.
 */
const answers: ReadonlyMap<string, unknown> = new Map([
  ...Object.entries(await (await fetch('answers.json')).json()),
  [CHANNELS.preferences.saveLayouts.name, undefined],
]);

const invoke = async (name: string): Promise<unknown> => {
  if (answers.has(name)) return answers.get(name);
  // Asked of a feature's backend, and there is none behind this window: the question stays open.
  if (name.startsWith(contributedName(''))) return new Promise(() => undefined);
  throw new Error(`${name}: no answer here.`);
};

const studio = createStudioBridge(
  {
    invoke,
    send: () => undefined,
    on: () => () => undefined,
    pathForFile: (file) => file.name,
  },
  {
    platform: 'darwin',
    windowRole: 'editor',
    projectPath: 'Outside',
    sceneId: null,
    versions: { electron: '', chrome: '', node: '' },
    smoke: false,
  },
);
Object.assign(window, { studio });
await import('./main.js');

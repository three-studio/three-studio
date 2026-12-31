# @three-studio/project-build

The game of a [Three Studio](https://github.com/three-studio/three-studio) project, built for the web: a folder of static
files, served from anywhere. The editor's File menu opens its dialog, where a project keeps named build profiles; what
opens the project does the work; and a command line builds the same profile to the same bytes.

```bash
npm install @three-studio/project-build @three-studio/core
```

An app takes a part per layer it builds, each after the kernel's own. The editor's window takes two:

```ts
import { activateCore } from '@three-studio/core';
import { activateEditor, createEditorRegistries } from '@three-studio/editor';
import * as projectBuildCore from '@three-studio/project-build/core';
import * as projectBuildEditor from '@three-studio/project-build/editor';
import { activateRuntime } from '@three-studio/runtime';

const registries = createEditorRegistries();
activateCore(registries);
projectBuildCore.activate(registries);
activateRuntime(registries);
activateEditor(registries);
projectBuildEditor.activate(registries);
```

What opens the project, in Node, takes `/core` and `/backend` the same way: the window asks, and the build is made there.
With no window, `gameBuilder` of `/backend` builds a profile of a project that is open:

```ts
import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, openProject } from '@three-studio/project';
import * as projectBuildBackend from '@three-studio/project-build/backend';
import * as projectBuildCore from '@three-studio/project-build/core';

const registries = createBackendRegistries();
activateCore(registries);
projectBuildCore.activate(registries);
activateBackend(registries);
projectBuildBackend.activate(registries);

export async function buildInto(projectPath: string, folder: string): Promise<string> {
  const project = await openProject({ registries, onAssetsChanged: () => undefined }, projectPath);
  const builder = projectBuildBackend.gameBuilder({ registries, playerRoots: [] });
  // The active profile, for `null`; or the one of an id.
  return (await builder.build(project, { profileId: null, folder }, (step) => console.error(step))).report;
}
```

`playerRoots` are where the prebuilt player is looked for first: an app that ships its own names its folder. This package
holds one, `dist/player`, for whoever names none. A game carries of it the modules it uses, and no other.

What the build writes in a folder, it alone writes again: `index.html`, `favicon.svg`, `files.json`, `player/` and
`game/`. Everything else there is left as it is. `files.json` lists each file with its size and its hash, which
`verifyBuild` compares the folder with.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project's build profiles | |
| `/host-api` | the editor's window and what opens the project, to speak to each other | `@three-studio/host-api` |
| `/editor` | the editor's window | `@three-studio/editor`, `@three-studio/host-api`, `@three-studio/ui`, `lucide-react`, `react`, `zustand` |
| `/backend` | what opens a project, in Node | `@three-studio/host-api`, `@three-studio/project` |

## License

[MIT](LICENSE)

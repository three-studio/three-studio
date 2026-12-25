# @three-studio/audio

Sound for [Three Studio](https://github.com/three-studio/three-studio): the clips of a project, the sources of a scene and
the ear that hears them — flat, in space, or anywhere between —, the mix a game plays, 32 voices at most over five buses,
`this.audio` for scripts, and what the editor shows and auditions of it all.

```bash
npm install @three-studio/audio @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own. A game takes two:

```ts
import * as audioCore from '@three-studio/audio/core';
import * as audioRuntime from '@three-studio/audio/runtime';
import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
audioCore.activate(registries);
activateRuntime(registries);
audioRuntime.activate(registries);
```

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor`, `@three-studio/runtime`, `@three-studio/ui`, `lucide-react`, `react`, `three`, `zustand` |
| `/backend` | what opens a project, in Node | `@three-studio/project` |

## License

[MIT](LICENSE)

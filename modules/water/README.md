# @three-studio/water

Flat reflective water for [Three Studio](https://github.com/three-studio/three-studio): a surface that ripples, reflects the
scene around it, and glints in the sky's sun, a light's or one of its own.

```bash
npm install @three-studio/water @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own. A game takes two:

```ts
import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';
import * as waterCore from '@three-studio/water/core';
import * as waterRuntime from '@three-studio/water/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
waterCore.activate(registries);
activateRuntime(registries);
waterRuntime.activate(registries);
```

A surface draws the scene a second time, mirrored, for each camera that sees it: its *Reflection quality* is the resolution of
that image.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor`, `lucide-react` |

## License

[MIT](LICENSE)

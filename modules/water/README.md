# @three-studio/water

Flat reflective water for [Three Studio](https://github.com/three-studio/three-studio): a surface that ripples, reflects the
scene around it, and glints in the sky's sun, a light's or one of its own.

```bash
npm install @three-studio/water @three-studio/render3d @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own and after render3d's, whose geometries a surface takes. A
game takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';
import * as waterCore from '@three-studio/water/core';
import * as waterRuntime from '@three-studio/water/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
render3dCore.activate(registries);
waterCore.activate(registries);
activateRuntime(registries);
render3dRuntime.activate(registries);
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

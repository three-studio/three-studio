# @three-studio/environment

What surrounds a scene in [Three Studio](https://github.com/three-studio/three-studio): a sky, the light all around it, and a
fog, each a component of an entity.

```bash
npm install @three-studio/environment @three-studio/render3d @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own and after render3d's, which the sky gives its sun. A game
takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as environmentCore from '@three-studio/environment/core';
import * as environmentRuntime from '@three-studio/environment/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
render3dCore.activate(registries);
environmentCore.activate(registries);
activateRuntime(registries);
render3dRuntime.activate(registries);
environmentRuntime.activate(registries);
```

- **Sky** — a colour, an equirectangular image (HDR, EXR, PNG, JPEG) or an analytic sky with its sun and its clouds.
- **Environment Light** — what every surface reflects and is lit by: the sky that is drawn, or an image of its own.
- **Fog** — linear, between two distances, or exponential.

A world draws one of each: the active scene's, the first in its Hierarchy. With nothing selected, the editor's Inspector says which
entity holds it, or adds one. The light of a sky is captured once for all the views it lights, in 6.3 MB of the GPU's memory.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor`, `lucide-react` |

## License

[MIT](LICENSE)

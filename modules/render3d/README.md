# @three-studio/render3d

What a 3D scene is made of in [Three Studio](https://github.com/three-studio/three-studio): meshes, imported models — glTF,
FBX and OBJ —, lights and cameras, the materials and the shaders they share, and what the editor adds, shows and edits of it
all.

```bash
npm install @three-studio/render3d @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own and before those of the modules that build on it, as
physics and water do. A game takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
render3dCore.activate(registries);
activateRuntime(registries);
render3dRuntime.activate(registries);
```

From four of them on, meshes of one geometry and one material are drawn as one, unless the project's *Batching* setting is
off. What opens a project makes a smaller copy of a model past 2 MiB, its geometry compressed, and a game loads that one.

What reads each format of model, and the tables three shades an area light with, are chunks of their own, asked for by the
first such file and the first such light: a game with neither loads none of it. A `RectAreaLight` of three's made by hand,
beside the project's own, needs its tables given first, with `RectAreaLightNode.setLTC`.

Another module builds the geometry a mesh describes with `buildGeometry`, and holds a model of the project with
`holdModel(cache, id, null)`: the cache reads the file once, whoever holds it.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor`, `@three-studio/runtime`, `lucide-react`, `react`, `three`, `zustand` |
| `/backend` | what opens a project, in Node | `@three-studio/project` |

## License

[MIT](LICENSE)

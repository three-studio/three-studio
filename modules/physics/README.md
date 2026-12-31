# @three-studio/physics

Physics for [Three Studio](https://github.com/three-studio/three-studio), by [Rapier](https://rapier.rs): rigid bodies, the
colliders that ride them and the joints between them, `this.body`, `this.physics` and the collision hooks for scripts, and
what the editor draws of it all.

```bash
npm install @three-studio/physics @three-studio/render3d @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own and after render3d's, whose meshes and models a collider
fits. A game takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as physicsCore from '@three-studio/physics/core';
import * as physicsRuntime from '@three-studio/physics/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
render3dCore.activate(registries);
physicsCore.activate(registries);
activateRuntime(registries);
render3dRuntime.activate(registries);
physicsRuntime.activate(registries);
```

Another module reaches a world's physics by `physicsOf(world)`: its bodies, joints, characters and queries, in types of our
own, and nothing of Rapier's.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor`, `@three-studio/runtime`, `@three-studio/ui`, `lucide-react`, `react`, `three` |

## License

[MIT](LICENSE)

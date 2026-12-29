# @three-studio/player-controller

A character the player drives, for [Three Studio](https://github.com/three-studio/three-studio): first person, third person
or free flight, by keyboard and mouse, or by on-screen sticks from the first touch. It walks through physics, up the slopes
and the steps its settings allow, and carries the game's camera.

```bash
npm install @three-studio/player-controller @three-studio/physics @three-studio/render3d @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own and after physics', which it walks through, and which comes
after render3d's. A game takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as physicsCore from '@three-studio/physics/core';
import * as physicsRuntime from '@three-studio/physics/runtime';
import * as playerControllerCore from '@three-studio/player-controller/core';
import * as playerControllerRuntime from '@three-studio/player-controller/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
render3dCore.activate(registries);
physicsCore.activate(registries);
playerControllerCore.activate(registries);
activateRuntime(registries);
render3dRuntime.activate(registries);
physicsRuntime.activate(registries);
playerControllerRuntime.activate(registries);
```

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor` |

## License

[MIT](LICENSE)

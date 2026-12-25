# @three-studio/particles

Particle emitters for [Three Studio](https://github.com/three-studio/three-studio): the component type, the system that
moves its particles and draws them, and what the editor shows of it.

```bash
npm install @three-studio/particles @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own. A game takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as particlesCore from '@three-studio/particles/core';
import * as particlesRuntime from '@three-studio/particles/runtime';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
particlesCore.activate(registries);
activateRuntime(registries);
particlesRuntime.activate(registries);
```

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime`, `three` |
| `/editor` | the editor's window | `@three-studio/editor`, `lucide-react` |

## License

[MIT](LICENSE)

# @three-studio/scripting

Scripts for [Three Studio](https://github.com/three-studio/three-studio): a project's own TypeScript on its entities. It
compiles them into the one file a build ships, writes the typings an editor of the author's own reads, shows each
property a script declares in the Inspector, and runs each class on what `@three-studio/runtime` gives a script.

```bash
npm install @three-studio/scripting @three-studio/core @three-studio/runtime three
```

An app takes a part per layer it builds, each after the kernel's own. A game takes two:

```ts
import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';
import * as scriptingCore from '@three-studio/scripting/core';
import * as scriptingRuntime from '@three-studio/scripting/runtime';

const registries = createRuntimeRegistries();
activateCore(registries);
scriptingCore.activate(registries);
activateRuntime(registries);
scriptingRuntime.activate(registries);
```

A script, for a project, is a file whose default export extends `Behaviour`:

```ts
// Spinner.ts
import { Behaviour } from '@three-studio/runtime';

export default class Spinner extends Behaviour {
  speed = 1;

  override onUpdate(delta: number): void {
    this.transform.rotation.y += this.speed * delta;
  }
}
```

A page that opens a build loads its scripts as one classic script, from the build's own address: its content security
policy has to let one run from there. An editor's loads what it has just compiled from a `blob:`.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads a project | |
| `/host-api` | the editor's window and what opens the project, to speak to each other | `@three-studio/host-api` |
| `/runtime` | a game, and the editor's view | `@three-studio/runtime` |
| `/editor` | the editor's window | `@three-studio/editor`, `@three-studio/host-api`, `@three-studio/runtime`, `lucide-react`, `zustand` |
| `/backend` | what opens a project, in Node | `@three-studio/host-api`, `@three-studio/project` |

## License

[MIT](LICENSE)

# @three-studio/devices

A game of [Three Studio](https://github.com/three-studio/three-studio) on a phone, before it is exported. The editor's
window launches what is on screen, unsaved edits included; a server where the project is open gives it to every device on
the same network that opens its link; and each device reports back: its log, its frame rate, a screenshot.

```bash
npm install @three-studio/devices @three-studio/core
```

An app takes a part per layer it builds, each after the kernel's own. The editor's window takes two:

```ts
import { activateCore } from '@three-studio/core';
import * as devicesCore from '@three-studio/devices/core';
import * as devicesEditor from '@three-studio/devices/editor';
import { activateEditor, createEditorRegistries } from '@three-studio/editor';
import { activateRuntime } from '@three-studio/runtime';

const registries = createEditorRegistries();
activateCore(registries);
devicesCore.activate(registries);
activateRuntime(registries);
activateEditor(registries);
devicesEditor.activate(registries);
```

What opens the project, in Node, takes `/core` and `/backend` the same way: the window asks, and the server is there.

Nothing listens before a window asks. The server then answers on every interface of the computer, under a link whose
first segment is a secret kept with the app's own data. It serves the prebuilt player, and adds to its page the device
client, `dist/client.js`: a script no entry gives, and no export carries.

| Entry | For | Beside `@three-studio/core` |
| --- | --- | --- |
| `/core` | whatever reads the server's settings, or speaks to a device | |
| `/host-api` | the editor's window and what opens the project, to speak to each other | `@three-studio/host-api` |
| `/editor` | the editor's window | `@three-studio/editor`, `@three-studio/host-api`, `@three-studio/ui`, `lucide-react`, `react`, `zustand` |
| `/backend` | what opens a project, in Node | `@three-studio/host-api`, `@three-studio/project` |

## License

[MIT](LICENSE)

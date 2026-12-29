# @three-studio/editor

The editor UI of [Three Studio](https://github.com/three-studio/three-studio) — a desktop 3D game
editor built on Three.js, React and Electron.

A React shell rather than a component library: dockable panels (Viewport, Hierarchy, Inspector, Project,
Console), transform gizmos and GPU picking in the viewport, an Inspector generated from each component's
declared schema, a command registry driving the menu bar, the toolbars, the palette and the shortcuts,
and the import dialog with its live previews.

```bash
npm install @three-studio/editor @three-studio/core @three-studio/host-api @three-studio/runtime @three-studio/ui react react-dom three @fontsource-variable/inter
```

With TypeScript, `@types/react`, `@types/react-dom` and `@types/three` too.

## Read this first

This package is the window of a specific application, not a general-purpose editor widget. It asks a **host**
for everything outside of it: the project, its files and their assets, the exports, the person's settings.
That is the object `@three-studio/host-api` types as `StudioBridge`. In Three Studio the Electron preload builds
it (`createStudioBridge`); anywhere else it is yours to write, and nothing opens without one.

It draws with three as [`@three-studio/runtime`](https://www.npmjs.com/package/@three-studio/runtime) does,
whose README has the patch of three it runs with.

## Use

```ts
// registries.ts
import { activateCore } from '@three-studio/core';
import { activateEditor, createEditorRegistries } from '@three-studio/editor';
import { activateRuntime } from '@three-studio/runtime';

// Layer by layer; a module's part goes after the kernel's part of its own: its README has the lines. With none, a scene is
// made of empty entities and prefabs: meshes, models, lights and cameras are `@three-studio/render3d`'s.
export const registries = createEditorRegistries();
activateCore(registries);
activateRuntime(registries);
activateEditor(registries);
```

```tsx
// main.tsx
import { Root, createEditorServices } from '@three-studio/editor';
import '@three-studio/editor/styles.css';
import type { StudioBridge } from '@three-studio/host-api';
import { OverlayProvider, createOverlayStack } from '@three-studio/ui';
import '@fontsource-variable/inter'; // The stylesheet asks for Inter Variable, and ships none.
import { createRoot } from 'react-dom/client';
import { registries } from './registries.js';

declare global {
  interface Window {
    readonly studio: StudioBridge;
  }
}

const container = document.getElementById('root');
if (container === null) throw new Error('No #root in this page.');

const overlays = createOverlayStack();
const services = createEditorServices(registries, window.studio, overlays);
// Before the first render, so that nothing is drawn with a default the person changed.
await services.settings.load();

// Deliberately no <StrictMode>: the viewport owns imperative GPU resources (renderer, device, physics world), and the
// double mount leaks a second one.
createRoot(container).render(
  <OverlayProvider stack={overlays}>
    <Root registries={registries} services={services} />
  </OverlayProvider>,
);
```

`styles.css` ships compiled: the Tailwind build, the kit's design tokens, dockview's stylesheet and the
classes of Three Studio's own modules, in one file. For markup of your own, run Tailwind over your sources
on your side.

## Status

A proof of concept, and the most application-specific of the packages. See the
[project README](https://github.com/three-studio/three-studio#-project-status).

## License

[MIT](LICENSE)

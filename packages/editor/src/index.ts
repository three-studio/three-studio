/*
 * The editor is a shell, not a component library: `Root` mounts the whole
 * application — launcher or editor window, chosen from the platform bridge —
 * and `App` is the editor window on its own. The chrome they render needs
 * `@three-studio/editor/styles.css` alongside them.
 */
export { App } from './App';
export { Root } from './Root';
/* What a window's composition root makes and fills, after core's and the runtime's. */
export { activateEditor } from './activate';
export { createEditorRegistries } from './registries';
export type { EditorRegistries } from './registries';
/* The window's overlay stack, made by its root: every surface that covers the window joins it. */
export { OverlayProvider, createOverlayStack } from './ui/overlays';
/* What a component type's editor part registers, in the kernel or in a module. */
export type { AddMenuEntry, AddMenuGroup, EntityMarker, EntityOverlay, HierarchyIcon } from './components/registry';

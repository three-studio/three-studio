import { activateCore } from '@three-studio/core';
import { activateEditor, createEditorRegistries } from '@three-studio/editor';
import { activateRuntime } from '@three-studio/runtime';
import { parts as coreParts } from '../modules/core.ts';
import { parts as editorParts } from '../modules/editor.ts';
import { parts as runtimeParts } from '../modules/runtime.ts';

/** What the README's `registries.ts` makes, with every module's parts. */
export const registries = createEditorRegistries();
activateCore(registries);
for (const part of coreParts) part.activate(registries);
activateRuntime(registries);
for (const part of runtimeParts) part.activate(registries);
activateEditor(registries);
for (const part of editorParts) part.activate(registries);

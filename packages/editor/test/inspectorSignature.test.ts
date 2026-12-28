import {
  createComponent,
  createCoreRegistries,
  createEntity,
  createCamera,
  createLight,
  createMeshComponent,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { inspectorSignature } from '../src/inspector/buildInspector';
import { paneEntriesFor } from '../src/inspector/panes';
import { shapeOf } from '../src/inspector/signature';
import { builtInRegistries } from './registries';
import { testServices } from './services';

const registries = builtInRegistries();
const services = testServices({ registries });
/** Every type the window knows, in the order they declare. */
const TYPES = registries.components.values().map((definition) => definition.id);

/*
 * What decides whether the Inspector is rebuilt or merely refreshed.
 *
 * The shape used to be a nine-armed switch restating by hand every `visibleWhen`
 * in `schema.ts`, ending in `default: return component.type`. A type not named
 * in it could never rebuild its panel at all: the values would refresh and the
 * conditional rows would never arrive. No type falls in that hole today — the
 * three the switch did not name declare no conditional row — which is exactly
 * why nobody would have found it before shipping one that did.
 */

describe('every component type is measured, not defaulted', () => {
  it('gives each type one bit per declared entry', () => {
    // The `default:` arm returned the bare type name, so a type it did not know
    // had a shape that could never change. Every type now answers with as many
    // bits as it has rows, which is the shape being read rather than guessed.
    for (const type of TYPES) {
      const { entries } = paneEntriesFor(registries, services, createComponent(registries, type));
      expect(shapeOf(entries, createComponent(registries, type))).toHaveLength(entries.length);
    }
  });

  it('names the lists that are not fixed by the type, and only those', () => {
    // A union's variant — a mesh's primitive, a water surface's sun — changes
    // the list itself, which no arrangement of bits can express. Everything else
    // does.
    const keys = TYPES.map((type) => paneEntriesFor(registries, services, createComponent(registries, type)).key);
    expect(keys.filter((key) => key.includes(':')).sort()).toEqual([
      'mesh:box',
      'water:sky',
    ]);
  });
});

describe('an entity’s panes', () => {
  it('stand in the order their types declare, however late one registered', () => {
    const late = createCoreRegistries();
    for (const definition of [...registries.components.values()].reverse()) late.components.register(definition);
    const crate = createEntity('Crate', [createCamera(), createLight('point'), createMeshComponent('box')]);
    services.documents.load(sceneWith([crate]));

    const signature = inspectorSignature({ ...registries, components: late.components }, services, crate.entity.id);
    expect(signature.split('|')[1]?.split(',').map((pane) => pane.split(/[:/]/)[0])).toEqual(['mesh', 'light', 'camera']);
  });
});

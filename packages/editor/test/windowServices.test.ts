import { createEntity, expandPrefabs, fixedId, type WindowServiceId } from '@three-studio/core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createStore } from 'zustand';
import { currentContext, defineCommand } from '../src/commands/command';
import { decorateRow, type HierarchyDecoration } from '../src/panels/hierarchyContributions';
import { buildRows } from '../src/panels/hierarchyRows';
import { defineWindowService } from '../src/services/defineWindowService';
import { startServices } from '../src/services/startServices';
import { contributedStores, watchServices, type EditorServices } from '../src/services/services';
import type { ReadonlyStore } from '../src/services/store';
import { buildMenu } from '../src/shell/menus';
import { sceneWith } from '../../core/test/fixtures';
import { sampledRegistries } from './registries';
import { captureConsole, testServices } from './services';

/*
 * What a module gives the window beside the kernel's services: made once per
 * window, after them, reached by its own definition, and followed wherever the
 * window asks the module's code for an answer.
 */

interface Lamp {
  readonly store: ReadonlyStore<{ readonly lit: boolean }>;
  turnOn(): void;
}

/** A module's service, a menu row that says its state, and a decoration that marks every row while it is lit. */
function lampIn(registries = sampledRegistries()) {
  const lamp = defineWindowService<Lamp>({
    id: fixedId('windowService', 'lamp'),
    create() {
      const store = createStore<{ readonly lit: boolean }>(() => ({ lit: false }));
      return { store, turnOn: () => store.setState({ lit: true }) };
    },
  });
  registries.windowServices.register(lamp);

  const command = defineCommand({
    id: fixedId('command', 'lamp.say'),
    label: ({ services }) => (lamp.of(services).store.getState().lit ? 'Lit' : 'Out'),
    can: () => true,
    run: () => {},
  });
  registries.commands.register(command);
  const menu = fixedId('menu', 'lamp');
  registries.menuSections.register({ id: fixedId('menuSection', 'lamp'), menu, order: 10, entries: [command.id] });

  const decoration: HierarchyDecoration = {
    id: fixedId('hierarchyDecoration', 'lamp'),
    decorate: (_, { services }) => (lamp.of(services).store.getState().lit ? { problems: ['lit'] } : null),
  };
  return { registries, lamp, menu, decoration };
}

describe('a service a module gives the window', () => {
  it('is made once for each window, after every service of the kernel’s', () => {
    const registries = sampledRegistries();
    const seen: EditorServices[] = [];
    const counter = defineWindowService({
      id: fixedId('windowService', 'counter'),
      create(services) {
        // The last the kernel makes, and one it hands to all the others.
        expect(services.viewport.current()).toBeNull();
        expect(services.documents.content().entities.size).toBe(0);
        seen.push(services);
        return { store: createStore(() => seen.length) };
      },
    });
    registries.windowServices.register(counter);

    const first = testServices({ registries });
    const second = testServices({ registries });

    expect(seen).toEqual([first, second]);
    expect(counter.of(first).store.getState()).toBe(1);
    expect(counter.of(second).store.getState()).toBe(2);
    expect(first.contributed).toContain(counter.of(first));
    expect(first.contributed).not.toContain(counter.of(second));
  });

  it('is handed the registries its window runs, which say what every module gives', () => {
    const registries = sampledRegistries();
    let handed: unknown = null;
    registries.windowServices.register(
      defineWindowService({
        id: fixedId('windowService', 'reader'),
        create(_, given) {
          handed = given;
          return {};
        },
      }),
    );

    testServices({ registries });

    expect(handed).toBe(registries);
  });

  it('costs its module and nothing else when it throws, which is said once', () => {
    const { registries, lamp } = lampIn();
    const broken = defineWindowService({
      id: fixedId('windowService', 'broken'),
      create() {
        throw new Error('no lamp oil');
      },
    });
    registries.windowServices.register(broken);

    // Devtools hears it too, muted here: the window's root has not captured the
    // page's console yet when the services are made.
    const devtools = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => devtools.mockRestore());
    const services = testServices({ registries });

    const said = services.console.store.getState().entries.map(({ text }) => text);
    expect(said).toEqual([expect.stringMatching(/^The window service broken threw.*no lamp oil/s)]);
    expect(() => broken.of(services)).toThrow('broken');
    expect(lamp.of(services).store.getState().lit).toBe(false);
  });

  it('is started once its window is mounted, and stopped with it', () => {
    const registries = sampledRegistries();
    const calls: string[] = [];
    registries.windowServices.register(
      defineWindowService({
        id: fixedId('windowService', 'watcher'),
        create: () => ({
          start() {
            calls.push('start');
            return () => void calls.push('stop');
          },
        }),
      }),
    );

    const services = testServices({ registries });
    expect(calls).toEqual([]);
    const stop = startServices(registries, services);
    expect(calls).toEqual(['start']);
    stop();
    expect(calls).toEqual(['start', 'stop']);
  });

  it('starts though another throws as it starts or stops, each said once', () => {
    const registries = sampledRegistries();
    const starting = (id: WindowServiceId, start: () => () => void) =>
      registries.windowServices.register(defineWindowService({ id, create: () => ({ start }) }));
    starting(fixedId('windowService', 'unstarted'), () => {
      throw new Error('no window');
    });
    starting(fixedId('windowService', 'unstopped'), () => () => {
      throw new Error('still held');
    });
    const last = vi.fn(() => () => {});
    starting(fixedId('windowService', 'last'), last);

    const services = testServices({ registries });
    const said = captureConsole(services.console);
    startServices(registries, services)();
    startServices(registries, services)();

    expect(last).toHaveBeenCalledTimes(2);
    expect(said().filter((text) => text.startsWith('The window service'))).toEqual([
      expect.stringMatching(/^The window service unstarted threw.*no window/s),
      expect.stringMatching(/^The window service unstopped threw.*still held/s),
    ]);
  });

  it('is followed by an open menu, until it closes', () => {
    const { registries, lamp, menu } = lampIn();
    const services = testServices({ registries });
    const rows = () => buildMenu(registries, menu, currentContext(registries, services)).map((entry) => entry?.label);
    const asked = vi.fn();
    const close = watchServices(services, asked);
    expect(rows()).toEqual(['Out']);

    lamp.of(services).turnOn();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(rows()).toEqual(['Lit']);

    close();
    lamp.of(services).turnOn();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('is followed by the Hierarchy, whose rows ask their decorations again', () => {
    const { registries, lamp, decoration } = lampIn();
    const services = testServices({ registries });
    const expanded = expandPrefabs(registries, sceneWith([createEntity('Door')]), new Map());
    const [row] = buildRows(expanded, new Set(), '');
    if (row === undefined) throw new Error('the scene has one row');
    const marks = () => decorateRow([decoration], row, { scene: expanded.scene, registries, services });

    const asked = vi.fn();
    for (const store of contributedStores(services)) store.subscribe(asked);
    expect(marks()).toBeNull();

    lamp.of(services).turnOn();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(marks()?.problems).toEqual(['lit']);
  });
});

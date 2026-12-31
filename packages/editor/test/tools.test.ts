import { fixedId, type EntityId } from '@three-studio/core';
import { Group, Object3D, PerspectiveCamera } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { addEntity } from '../src/commands/sceneCommands';
import { selectSelection } from '../src/services/documents';
import type { EditorServices } from '../src/services/services';
import { followTool, type ToolHost } from '../src/tools/followTool';
import { selectOnClick, type ToolView, type ViewportTool } from '../src/tools/tool';
import { MOVE_TOOL, SELECT_TOOL } from '../src/tools/transformTools';
import type { ActiveTool, ToolPointer, ToolSurface } from '../src/viewport/toolSurface';
import { sampledRegistries } from './registries';
import { captureConsole, testServices } from './services';

/*
 * The edit view's tools: what the pointer is handed once the camera and the
 * handles have passed on it. The kernel's four are tools like any other — three
 * set the gizmo, all four select on a click.
 */

/** A pointer at `x`, nothing held. */
const at = (x: number, keys: Partial<Pick<ToolPointer, 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>> = {}): ToolPointer => ({
  clientX: x,
  clientY: 0,
  button: 0,
  buttons: 0,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  pressure: 0.5,
  pointerType: 'mouse',
  ...keys,
});

/**
 * The edit view as `followTool` drives it, doing what the viewport does when a
 * tool is left: its `dispose`, the handles off, its drawing emptied.
 */
function viewOf(services: EditorServices, picked: () => EntityId | null = () => null) {
  const drawing = new Group();
  const camera = new PerspectiveCamera();
  const surface: ToolSurface = {
    camera,
    setGizmo: (mode) => services.viewport.setGizmo(mode),
    pick: picked,
    hit: () => null,
    drawing,
  };
  let tool: ActiveTool | null = null;
  const host: ToolHost & { current(): ActiveTool | null } = {
    surface,
    useTool: (next) => {
      if (tool !== null) {
        tool.handlers.dispose?.();
        services.viewport.setGizmo(null);
        drawing.clear();
      }
      tool = next;
    },
    current: () => tool,
  };
  return host;
}

describe('the kernel’s tools', () => {
  it('are Select, Move, Rotate and Scale, on Q, W, E and R by position', () => {
    const { tools } = sampledRegistries();
    expect(tools.values().map(({ id, label, key }) => [id, label, key])).toEqual([
      ['select', 'Select', 'KeyQ'],
      ['translate', 'Move', 'KeyW'],
      ['rotate', 'Rotate', 'KeyE'],
      ['scale', 'Scale', 'KeyR'],
    ]);
  });

  it('show their handles while active, and none once left', () => {
    const registries = sampledRegistries();
    const services = testServices({ registries });
    const stop = followTool(registries, services, viewOf(services));
    const gizmo = () => services.viewport.store.getState().gizmo;

    // A window starts on Move.
    expect(gizmo()).toBe('translate');
    services.viewport.setTool(fixedId('viewportTool', 'rotate'));
    expect(gizmo()).toBe('rotate');
    services.viewport.setTool(fixedId('viewportTool', 'scale'));
    expect(gizmo()).toBe('scale');
    services.viewport.setTool(SELECT_TOOL);
    expect(gizmo()).toBeNull();
    services.viewport.setTool(MOVE_TOOL);
    expect(gizmo()).toBe('translate');

    stop();
    expect(gizmo()).toBeNull();
  });
});

describe('following the tool', () => {
  /** The kernel's registries, and a tool of a test's own beside them. */
  function withTool(tool: ViewportTool) {
    const registries = sampledRegistries();
    registries.tools.register(tool);
    const services = testServices({ registries });
    const view = viewOf(services);
    return { registries, services, view, stop: followTool(registries, services, view) };
  }

  it('leaves the last tool — disposed, its drawing emptied, the handles off — before the next one starts', () => {
    const calls: string[] = [];
    const { services, view } = withTool({
      id: fixedId('viewportTool', 'test.brush'),
      label: 'Brush',
      icon: () => null,
      activate: (surface) => {
        calls.push(`activate: drawing ${surface.drawing.children.length}, gizmo ${services.viewport.store.getState().gizmo}`);
        surface.drawing.add(new Object3D());
        surface.setGizmo('rotate');
        return { dispose: () => calls.push('dispose') };
      },
    });

    services.viewport.setTool(fixedId('viewportTool', 'test.brush'));
    expect(view.surface.drawing.children).toHaveLength(1);
    services.viewport.setTool(SELECT_TOOL);

    expect(calls).toEqual(['activate: drawing 0, gizmo null', 'dispose']);
    expect(view.surface.drawing.children).toHaveLength(0);
    expect(services.viewport.store.getState().gizmo).toBeNull();
  });

  it('sets a tool that throws aside for the window, back to Select, said once', () => {
    const thrower = fixedId('viewportTool', 'test.thrower');
    const { services, view } = withTool({
      id: thrower,
      label: 'Thrower',
      icon: () => null,
      activate: () => ({
        press: () => {
          throw new Error('boom');
        },
      }),
    });
    const lines = captureConsole(services.console);

    services.viewport.setTool(thrower);
    // As the view calls a handler: in place, the fault handed to the tool's own.
    const pressed = (tool: ActiveTool | null) => {
      try {
        tool?.handlers.press?.(at(0));
      } catch (error) {
        tool?.fault(error);
      }
    };
    pressed(view.current());

    expect(services.viewport.store.getState().tool).toBe(SELECT_TOOL);
    // Picked again, it is Select.
    services.viewport.setTool(thrower);
    expect(services.viewport.store.getState().tool).toBe(SELECT_TOOL);
    expect(lines()).toEqual([expect.stringContaining('The tool test.thrower threw')]);
  });
});

describe('the click that selects', () => {
  const registries = sampledRegistries();

  function clicking(target: () => EntityId | null) {
    const services = testServices({ registries });
    const ids = [samples.boxEntity(), samples.boxEntity()].map((made) => addEntity(services.documents, made));
    const view: ToolView = { ...viewOf(services, target).surface, services, registries };
    const handlers = selectOnClick(view);
    const click = (from: ToolPointer, to: ToolPointer = from) => {
      handlers.press?.(from);
      handlers.release?.(to, false);
    };
    const selection = () => selectSelection(services.documents.store.getState());
    return { ids, services, click, handlers, selection };
  }

  it('selects what it lands on, alone', () => {
    let target: EntityId | null = null;
    const { ids, services, click, selection } = clicking(() => target);
    services.documents.select(ids.slice(0, 1));
    target = ids[1] ?? null;

    click(at(10));

    expect(selection()).toEqual([ids[1]]);
  });

  it('toggles it with Shift, Cmd or Ctrl', () => {
    let target: EntityId | null = null;
    const { ids, click, selection } = clicking(() => target);
    const [first, second] = ids;
    target = first ?? null;
    click(at(0));
    target = second ?? null;

    click(at(0, { shiftKey: true }));
    expect(selection()).toEqual([first, second]);
    click(at(0, { metaKey: true }));
    expect(selection()).toEqual([first]);
    click(at(0, { ctrlKey: true }));
    expect(selection()).toEqual([first, second]);
  });

  it('clears the selection on empty space', () => {
    const { ids, services, click, selection } = clicking(() => null);
    services.documents.select(ids);

    click(at(10));

    expect(selection()).toEqual([]);
  });

  it('selects nothing after a drag past 4 px, with Alt, or when the press was cancelled', () => {
    const { ids, services, click, handlers, selection } = clicking(() => ids[1] ?? null);
    const before = ids.slice(0, 1);
    services.documents.select(before);

    click(at(10), at(15));
    click(at(10, { altKey: true }));
    handlers.press?.(at(10));
    handlers.release?.(at(10), true);

    expect(selection()).toEqual(before);
  });
});

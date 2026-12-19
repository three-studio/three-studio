import type { Registry, ViewportToolId } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import type { EditorServices } from '../services/services';
import type { ActiveTool, ToolSurface } from '../viewport/toolSurface';
import type { ViewportTool } from './tool';
import { SELECT_TOOL } from './transformTools';

/** What `followTool` drives of the viewport: its surface, and the one tool it hears. */
export interface ToolHost {
  readonly surface: ToolSurface;
  /** Hands the pointer over; a tool left is disposed, its handles and its drawing taken off. */
  useTool(tool: ActiveTool | null): void;
}

/**
 * Keeps the viewport's tool the one the viewport service names: at each change
 * the tool left is disposed, the handles taken off and its drawing emptied,
 * then the next one activated. Run by the Viewport panel once its viewport is
 * made; stopped, it leaves no tool — no panel, no canvas to hear.
 *
 * A tool whose code throws — its `activate`, a handler, its frame — is said
 * once and set aside for as long as this runs: the view goes back to Select,
 * and picking the tool again picks Select.
 */
export function followTool(
  registries: RuntimeRegistries & { readonly tools: Registry<ViewportToolId, ViewportTool> },
  services: EditorServices,
  viewport: ToolHost,
): () => void {
  const { viewport: state } = services;
  const view = { ...viewport.surface, services, registries };
  const setAside = new Set<ViewportToolId>();

  const fault = (id: ViewportToolId, error: unknown): void => {
    services.console.fault({ kind: 'tool', id }, error);
    setAside.add(id);
    viewport.useTool(null);
    if (id !== SELECT_TOOL) state.setTool(SELECT_TOOL);
  };

  const use = (id: ViewportToolId): void => {
    viewport.useTool(null);
    const tool = setAside.has(id) ? undefined : registries.tools.get(id);
    if (tool === undefined) {
      // Set aside, or no part registers it: Select, unless that is what failed.
      if (id !== SELECT_TOOL) state.setTool(SELECT_TOOL);
      return;
    }
    try {
      const handlers = tool.activate(view);
      viewport.useTool({ handlers, fault: (error) => fault(id, error) });
    } catch (error) {
      fault(id, error);
    }
  };

  use(state.store.getState().tool);
  const stop = state.store.subscribe((next, previous) => {
    if (next.tool !== previous.tool) use(next.tool);
  });
  return () => {
    stop();
    viewport.useTool(null);
  };
}

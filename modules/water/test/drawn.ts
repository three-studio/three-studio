import type { EntityId } from '@three-studio/core';
import type { SceneBinder } from '@three-studio/runtime';
import { WaterSurface } from '../src/runtime/surface';

/** The surface drawn for an entity. */
export function surfaceOf(binder: SceneBinder, entityId: EntityId): WaterSurface {
  const surface = binder.getObject(entityId)?.children.find((child) => child instanceof WaterSurface);
  if (!(surface instanceof WaterSurface)) throw new Error('The water drew no surface.');
  return surface;
}

/** Where a surface's glint comes from when it is drawn, rounded, and the colour of it. */
export function litBy(surface: WaterSurface): { direction: number[]; color: string } {
  // What the renderer does as it draws an object, with none of the arguments a surface reads.
  Reflect.apply(surface.onBeforeRender, surface, []);
  return { direction: rounded(surface.sunDirection.value.toArray()), color: surface.sunColor.value.getHexString() };
}

export const rounded = (direction: readonly number[]): number[] => direction.map((value) => Math.round(value * 1e6) / 1e6 + 0);

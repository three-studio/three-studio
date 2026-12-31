import type { Disposable, EntityId } from '@three-studio/core';
import { sunOf } from '@three-studio/render3d/runtime';
import type { SceneBinder, SystemContext } from '@three-studio/runtime';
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

/** What a water glints from by itself, where there is no sky. */
export const ASLANT = { direction: [0.707107, 0.707107, 0], color: 'ffffff' };

/** A sky at noon, red, which provides its sun to what `ctx` draws. */
export const OVERHEAD = { direction: [0, 1, 0], color: 'ff0000' };
export const noonOver = (ctx: SystemContext): Disposable =>
  sunOf(ctx).provide(null, {
    read(direction, color) {
      direction.set(0, 1, 0);
      color.set('#ff0000');
      return true;
    },
  });

import type { CoreRegistries, Disposable } from '@three-studio/core';
import type { WaterComponent } from './schema';
import { waterType } from './type';

/* Water, the core part: the component type, as data. */

declare module '@three-studio/core' {
  interface ComponentTypes {
    water: WaterComponent;
  }
}

/** Registers the water type. Disposing takes it out again. */
export function activate(registries: CoreRegistries): Disposable {
  return registries.components.register(waterType);
}

export { createWaterEntity } from './defaults';
export { waterSchema } from './schema';
export type { WaterComponent, WaterSun } from './schema';
export { waterType };

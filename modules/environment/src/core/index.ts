import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { environmentLightType } from './environmentLight';
import type { EnvironmentLightComponent } from './environmentLight/schema';
import { fogType } from './fog';
import type { FogComponent } from './fog/schema';
import { skyType } from './sky';
import type { SkyComponent } from './sky/schema';
import { starter } from './starter';

/* What surrounds a scene, the core part: a sky, the light all around and a fog, as data, and what every new scene holds of them. */

declare module '@three-studio/core' {
  interface ComponentTypes {
    sky: SkyComponent;
    environmentLight: EnvironmentLightComponent;
    fog: FogComponent;
  }
}

/** Registers the three types and the starter. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(skyType),
    registries.components.register(environmentLightType),
    registries.components.register(fogType),
    registries.starters.register(starter),
  ]);
}

export { environmentLightType, fogType, skyType };
export type { EnvironmentLightComponent } from './environmentLight/schema';
export type { FogComponent } from './fog/schema';
export type { ProceduralSky, SkyComponent, SkySource } from './sky/schema';

import { createEntity, fixedId, variantFactory, type ComponentDoc, type EntityTemplate, type SceneDoc } from '@three-studio/core';
import {
  environmentLightType,
  fogType,
  skyType,
  type EnvironmentLightComponent,
  type FogComponent,
  type SkySource,
} from '@three-studio/environment/core';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { environmentLightSchema } from '../src/core/environmentLight/schema';
import { fogSchema } from '../src/core/fog/schema';
import { skySchema } from '../src/core/sky/schema';

/* What surrounds a scene, as a test writes it. */

/** Each variant at its defaults. */
export const skySource = variantFactory(skySchema.source);
export const lightSource = variantFactory(environmentLightSchema.source);
export const falloff = variantFactory(fogSchema.falloff);

/** What an entity holds of the three, at their defaults but for what is said. */
export interface Around {
  readonly sky?: SkySource;
  readonly light?: Partial<Pick<EnvironmentLightComponent, 'intensity' | 'source'>>;
  readonly fog?: Partial<Pick<FogComponent, 'color' | 'falloff'>>;
}

/** Under the same ids each time: what differs from the last is then an edit of it. */
const holding = ({ sky, light, fog }: Around): ComponentDoc[] => [
  ...(sky ? [{ ...skyType.create(), id: fixedId('component', 'sky'), source: sky }] : []),
  ...(light ? [{ ...environmentLightType.create(), id: fixedId('component', 'light'), ...light }] : []),
  ...(fog ? [{ ...fogType.create(), id: fixedId('component', 'fog'), ...fog }] : []),
];

/** An entity of its own that holds these. */
export const surrounding = (name: string, around: Around): EntityTemplate => createEntity(name, holding(around));

const { entity } = createEntity('Environment');

/** A scene of one entity, which holds these: the same entity each time. */
export const under = (around: Around): SceneDoc => sceneWith([{ entity, components: holding(around) }]);

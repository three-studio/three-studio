import { createEntity, type AssetId, type EntityTemplate } from '@three-studio/core';
import { modelType } from '.';

export function createModelEntity(assetId: AssetId, name: string): EntityTemplate {
  return createEntity(name, [{ ...modelType.create(), assetId }]);
}

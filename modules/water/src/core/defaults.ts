import { createEntity, type EntityTemplate } from '@three-studio/core';
import { waterType } from './type';

export function createWaterEntity(): EntityTemplate {
  const template = createEntity('Water', [waterType.create()]);
  template.entity.transform.rotation = [-Math.PI / 2, 0, 0];
  return template;
}

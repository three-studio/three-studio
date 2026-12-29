import { createEntity, fixedId } from '@three-studio/core';
import { createCamera, createCameraEntity, createLightEntity } from '@three-studio/render3d/core';
import { SceneBinder } from '@three-studio/runtime';
import { OrthographicCamera, PerspectiveCamera } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { binderOptions, systemContext } from '../../../packages/runtime/test/binders';
import { standInForTheBrowser, takeTheBrowserBack, worldRigOn } from '../../../packages/runtime/test/worldRig';
import { CameraSystem } from '../src/runtime/camera/system';
import { gameRegistries } from './registries';

/*
 * What a camera component makes: the camera an edit writes on, and the claim it
 * lays on the world's view.
 */

const registries = gameRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const CAM = fixedId('entity', 'cam');

function context() {
  const ctx = systemContext(registries);
  return { ctx, arena: ctx.arena };
}

describe('the camera system', () => {
  it('writes the frustum onto the camera it already built', () => {
    const { ctx } = context();
    const system = new CameraSystem();
    const component = createCamera('perspective');
    const handle = system.mount(CAM, component, ctx);

    const patched = system.patch(handle, component, { ...component, fov: 30 }, ctx);
    expect(patched).not.toBe('remount');
    expect(handle.camera instanceof PerspectiveCamera && handle.camera.fov).toBe(30);
  });

  it('asks to be remounted when the projection changes', () => {
    const { ctx } = context();
    const system = new CameraSystem();
    const component = createCamera('perspective');
    const handle = system.mount(CAM, component, ctx);

    expect(system.patch(handle, component, createCamera('orthographic'), ctx)).toBe('remount');
    expect(system.mount(CAM, createCamera('orthographic'), ctx).camera).toBeInstanceOf(OrthographicCamera);
  });

  it('frees nothing, because a camera has no dispose', () => {
    const { ctx, arena } = context();
    const system = new CameraSystem();
    const handle = system.mount(CAM, createCamera('perspective'), ctx);

    // Adding a camera to the disposables alongside the lights threw
    // `disposable.dispose is not a function` on the first Stop.
    expect(() => system.unmount(handle, ctx)).not.toThrow();
    expect(() => arena.flush()).not.toThrow();
  });

  it('is asked by a binder to free nothing either, when its entity goes', () => {
    const binder = new SceneBinder(binderOptions(registries));
    onTestFinished(() => binder.dispose());
    binder.sync(sceneWith([createEntity('Camera', [createCamera()])]));

    binder.sync(sceneWith([]));
    expect(() => binder.beginFrame()).not.toThrow();
  });
});

describe('the cameras of a scene', () => {
  it('claim the view in Play, the main one drawn through and two of them said', async () => {
    const first = createCameraEntity();
    const second = createCameraEntity();
    const plain = createCameraEntity();
    for (const camera of [first, second]) {
      const component = camera.components[0];
      if (component?.type !== 'camera') throw new Error('A camera entity holds a camera.');
      component.isMain = true;
    }
    const rig = await worldRigOn(gameRegistries())([plain, first, second, createLightEntity('directional')]);

    expect(rig.world.cameras.active).toBe(rig.world.binder.getObject(first.entity.id)?.children[0]);
    expect(rig.world.warnings).toContain('2 cameras are marked main; the first one is used.');
    expect(rig.world.warnings.filter((line) => line.includes('No camera'))).toEqual([]);
  });
});

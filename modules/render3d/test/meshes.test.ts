import { fixedId, type AssetId } from '@three-studio/core';
import {
  createMaterial,
  createMeshComponent,
  materialKind,
  type MaterialDef,
  type MeshComponent,
} from '@three-studio/render3d/core';
import { ENTITY_ID_KEY } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { held } from '../../../packages/core/test/fixtures';
import { materialsOf } from '../src/runtime/materials';
import { MeshSystem } from '../src/runtime/mesh/system';
import { drawnContext } from './context';
import { gameRegistries } from './registries';

/*
 * What a mesh draws, its system asked alone: what an edit writes in place, and
 * what it builds again.
 */

const registries = gameRegistries();

const MAT_1 = fixedId('asset', 'mat-1');
const CUBE = fixedId('entity', 'cube');
const CUBE_1 = fixedId('entity', 'cube-1');
const ENTITY_A = fixedId('entity', 'a');
const ENTITY_B = fixedId('entity', 'b');

/** What a mesh is mounted with: these materials of the project, and no file. */
function context(materials: ReadonlyMap<AssetId, MaterialDef> = new Map()) {
  const ctx = drawnContext(registries, { libraries: new Map([held(materialKind, materials)]) });
  return { ctx, arena: ctx.arena };
}

/** The box `component` draws, as wide as asked. */
const widened = (component: MeshComponent, width: number): MeshComponent =>
  component.geometry.kind === 'box' ? { ...component, geometry: { ...component.geometry, width } } : component;

describe('the mesh system', () => {
  it('keeps the geometry, the material and the mesh across an edit that touches none', () => {
    const { ctx, arena } = context();
    const system = new MeshSystem();
    const component = createMeshComponent('box');

    const first = system.mount(CUBE, component, ctx);
    const { mesh } = first;
    const { geometry, material } = mesh;
    const next: MeshComponent = { ...component, castShadow: false };
    const second = system.patch(first, component, next, ctx);

    // Immer preserves the identity of what a mutation did not touch, so the
    // material's values compare equal by reference and nothing is rebuilt.
    expect(second.mesh).toBe(mesh);
    expect(mesh.geometry).toBe(geometry);
    expect(mesh.material).toBe(material);
    expect(mesh.castShadow).toBe(false);
    expect(arena.sizes.geometries).toBe(1);
  });

  it('swaps the geometry and gives the old one back when the shape changes', () => {
    const { ctx, arena } = context();
    const system = new MeshSystem();
    const component = createMeshComponent('box');
    const first = system.mount(CUBE, component, ctx);
    const { mesh } = first;
    const { geometry } = mesh;

    const next = widened(component, 4);
    const second = system.patch(first, component, next, ctx);

    expect(mesh.geometry).not.toBe(geometry);
    // Exactly one reference per live handle: the old key was released as the
    // new one was taken, so the pool holds one and not two.
    expect(arena.sizes.geometries).toBe(1);
    // And the `Mesh` survives, which keeps the outline and the gizmo pointing
    // at the same object.
    expect(second.mesh).toBe(mesh);
  });

  it('patches an embedded material in place while the slots are unchanged', () => {
    const { ctx } = context();
    const system = new MeshSystem();
    const component = createMeshComponent('box');
    const handle = system.mount(CUBE, component, ctx);
    const { material } = handle.mesh;

    const next: MeshComponent = {
      ...component,
      material: { ...component.material, color: '#ff0000', roughness: 0.1 },
    };
    system.patch(handle, component, next, ctx);

    // A node material with a different texture slot is a different shader
    // pipeline; a colour is a uniform. Rebuilding for a uniform is what cost
    // 240ms per inspector drag on a subdivided ground.
    expect(handle.mesh.material).toBe(material);
  });

  it('rebuilds the material when a texture slot is filled', () => {
    const { ctx } = context();
    const system = new MeshSystem();
    const component = createMeshComponent('box');
    const handle = system.mount(CUBE, component, ctx);
    const { material } = handle.mesh;

    const next: MeshComponent = {
      ...component,
      material: { ...component.material, normalMapId: fixedId('asset', 'tex-1') },
    };
    system.patch(handle, component, next, ctx);

    expect(handle.mesh.material).not.toBe(material);
  });

  it('shares one material between every mesh naming the same asset', () => {
    const { ctx } = context(new Map([[MAT_1, createMaterial('#00ff00')]]));
    const system = new MeshSystem();
    const component: MeshComponent = { ...createMeshComponent('box'), materialId: MAT_1 };

    const one = system.mount(ENTITY_A, component, ctx);
    const two = system.mount(ENTITY_B, { ...component, id: fixedId('component', 'other') }, ctx);

    expect(two.mesh.material).toBe(one.mesh.material);
    expect(materialsOf(ctx).size).toBe(1);

    system.unmount(one, ctx);
    expect(materialsOf(ctx).size).toBe(1);
    system.unmount(two, ctx);
    expect(materialsOf(ctx).size).toBe(0);
  });

  it('hands its private material over when the mesh is linked to an asset', () => {
    const { ctx, arena } = context(new Map([[MAT_1, createMaterial('#00ff00')]]));
    const system = new MeshSystem();
    const component = createMeshComponent('box');
    const first = system.mount(CUBE, component, ctx);

    let disposed = 0;
    first.own?.material.addEventListener('dispose', () => (disposed += 1));

    const linked: MeshComponent = { ...component, materialId: MAT_1 };
    system.patch(first, component, linked, ctx);
    arena.flush();

    // Nothing else can free it: an embedded material is owned by its handle
    // alone, so a handle that stops holding one has to say so.
    expect(disposed).toBe(1);
  });

  it('stamps the entity id, or the object is silently unclickable', () => {
    const { ctx } = context();
    const system = new MeshSystem();
    const component = createMeshComponent('box');

    const handle = system.mount(CUBE_1, component, ctx);
    expect(handle.mesh.userData[ENTITY_ID_KEY]).toBe(CUBE_1);

    const patched = system.patch(handle, component, { ...component, castShadow: false }, ctx);
    expect(patched.mesh.userData[ENTITY_ID_KEY]).toBe(CUBE_1);
  });
});

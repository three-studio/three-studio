import { fixedId } from '@three-studio/core';
import type { OverlayDrawing, WorldOverlay } from '@three-studio/editor';
import { physicsDebugLines, type DebugLines } from '@three-studio/physics/runtime';
import type { World } from '@three-studio/runtime';
import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments } from 'three/webgpu';

/**
 * Rapier's debug view, as the editor lays it over the running game: every
 * collider as the solver holds it, each body's axes and each joint, in
 * Rapier's own colours, which tell fixed, dynamic and kinematic bodies apart
 * and dim a sleeping one.
 *
 * A world overlay's drawing: laid onto the game's image, never in the running
 * world's scene, which carries nothing of the editor's, so that what Play draws
 * is what a build draws.
 */
export class PhysicsDebug implements OverlayDrawing {
  readonly root = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({
      // Rapier's RGBA as it is: three's vertex colour is a `vec4`.
      vertexColors: true,
      fog: false,
      toneMapped: false,
      // Over everything, as a collider's gizmo is: a collider lies on the faces
      // of the mesh it fits, and a depth test cut its lines into dashes.
      depthTest: false,
      depthWrite: false,
    }),
  );
  private positions = new BufferAttribute(new Float32Array(0), 3);
  private colors = new BufferAttribute(new Float32Array(0), 4);
  /** What was written last: the world hands the same arrays again until its next tick. */
  private shown: DebugLines | null = null;

  constructor() {
    this.root.geometry.setAttribute('position', this.positions).setAttribute('color', this.colors);
    // Rewritten in place, so the bounding sphere three keeps would cull it.
    this.root.frustumCulled = false;
  }

  /**
   * The world's lines as of its last tick; whether there is any. Read only
   * while it is shown, since the world hands new arrays at each tick it is
   * read. A world without physics hands none.
   */
  update(world: World): boolean {
    const lines = physicsDebugLines(world);
    return lines !== null && this.show(lines);
  }

  /** Draws these lines, copying nothing it was handed last time; whether there is any. */
  show(lines: DebugLines): boolean {
    const { vertices, colors } = lines;
    if (vertices === this.shown?.vertices && colors === this.shown.colors) return vertices.length > 0;
    this.shown = lines;

    const points = vertices.length / 3;
    if (points > this.positions.count) this.grow(points);
    this.positions.copyArray(vertices);
    this.colors.copyArray(colors);
    this.positions.needsUpdate = true;
    this.colors.needsUpdate = true;
    this.root.geometry.setDrawRange(0, points);
    return points > 0;
  }

  dispose(): void {
    this.root.geometry.dispose();
    this.root.material.dispose();
  }

  /**
   * Room for this many points at least, at twice the room there was: a scene
   * gaining a body now and then reallocates seldom, and one losing a body
   * reallocates nothing. A buffer cannot grow, so the geometry is a new one.
   */
  private grow(points: number): void {
    const room = Math.max(points, 2 * this.positions.count);
    this.positions = new BufferAttribute(new Float32Array(room * 3), 3);
    this.colors = new BufferAttribute(new Float32Array(room * 4), 4);
    this.root.geometry.dispose();
    this.root.geometry = new BufferGeometry()
      .setAttribute('position', this.positions)
      .setAttribute('color', this.colors);
  }
}

/** Rapier's debug view, over the game; the play bar's Physics toggles it. */
export const physicsDebugOverlay: WorldOverlay = {
  id: fixedId('worldOverlay', 'physics'),
  create: () => new PhysicsDebug(),
};

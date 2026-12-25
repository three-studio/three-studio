import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments } from 'three/webgpu';

/**
 * The lines a selected collider and a selected joint are drawn with, over
 * everything, and written again each time what they follow changes.
 *
 * Placed by hand, through `matrix`: the annotation group sits at the world's
 * origin.
 */
export class OutlineLines extends LineSegments<BufferGeometry, LineBasicMaterial> {
  private positions = new BufferAttribute(new Float32Array(0), 3);

  constructor(color: number) {
    super(
      new BufferGeometry(),
      new LineBasicMaterial({
        color,
        fog: false,
        toneMapped: false,
        // A collider's lines lie on the faces of the mesh it fits, where a depth
        // test cut them into dashes, and a joint's anchor sits inside the meshes
        // it joins. Drawn through everything, as the selection's box.
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    );
    this.geometry.setAttribute('position', this.positions);
    this.matrixAutoUpdate = false;
    // three computes a bounding sphere once, and these points are rewritten in
    // place afterwards: the one it kept would cull the outline at grazing angles.
    this.frustumCulled = false;
  }

  /**
   * In place while the count holds, as when a size is dragged; a new geometry
   * when it changes, as when a rounding is switched on, since a buffer cannot
   * grow. Nothing when nothing changed. Hidden while it holds no point.
   */
  protected write(outline: Float32Array): void {
    this.visible = outline.length > 0;
    const current = this.positions.array;
    if (outline.length === current.length) {
      if (outline.every((value, i) => value === current[i])) return;
      this.positions.copyArray(outline);
      this.positions.needsUpdate = true;
      return;
    }
    this.geometry.dispose();
    this.positions = new BufferAttribute(outline, 3);
    this.geometry = new BufferGeometry().setAttribute('position', this.positions);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

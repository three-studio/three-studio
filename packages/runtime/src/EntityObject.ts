import { Group, Mesh, Object3D } from 'three/webgpu';

/** How many numbers a pose is kept in: a position, a quaternion, a scale. */
const POSE = 10;

/** three's own walk, which what must be walked each time has replaced by one of its own: a camera, a skinned mesh. */
const { updateMatrixWorld } = Object3D.prototype;

/**
 * The object an entity's components hang theirs from, which carries its
 * transform and is walked for less: a frame walks the world once
 * (`World.prepareDraw`), and passes over what has not moved. three composes and
 * multiplies every matrix at every walk, 0.7 ms for the three thousand entities
 * of a level where a handful move.
 *
 * What moved is read from the poses, each compared with the one its world matrix
 * was last walked at. Nobody could say it: a script writes its object's position
 * and tells no one, and three's own mark, `matrixWorldNeedsUpdate`, is lowered by
 * whoever asks for a world matrix between two walks, as physics does.
 *
 * What a pose does not place is never passed over: a matrix written by hand, a
 * pivot. Nor is what holds objects of its own, a light its target, a model its
 * nodes: three walks those, once a frame.
 */
export class EntityObject extends Group {
  /** Grows each time this object, or a mesh right under it, is placed again: a batch writes its member only then. */
  placed = 0;
  /** What it hung from and held at the last walk. */
  private under: Object3D | null = null;
  private held: readonly Object3D[] = [];
  /** The poses of that walk: its own, then those of the children that are no entity, in their order. */
  private poses = unposed(1);

  override updateMatrixWorld(force?: boolean): void {
    if (force === true || !this.stands()) {
      super.updateMatrixWorld(true);
      this.keep();
      return;
    }
    const { children, poses } = this;
    let at = 0;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child === undefined) continue;
      if (child instanceof EntityObject) {
        child.updateMatrixWorld();
        continue;
      }
      at += POSE;
      const stands = standsAt(child, poses, at);
      if (stands && child.matrixWorldNeedsUpdate && child.children.length === 0 && child.updateMatrixWorld === updateMatrixWorld) continue;
      child.updateMatrixWorld(true);
      keepPose(child, poses, at);
      if (!stands && child instanceof Mesh) this.placed += 1;
    }
  }

  /** Asked for between two walks at another pose than the last one's, it may be back at that one by the next, which must place it. */
  override updateWorldMatrix(updateParents: boolean, updateChildren: boolean, force?: boolean): void {
    super.updateWorldMatrix(updateParents, updateChildren, force);
    if (this.parent !== this.under || !standsAt(this, this.poses, 0)) this.poses[0] = Number.NaN;
  }

  /** Whether it is where the last walk left it, holding what it held. */
  private stands(): boolean {
    return this.parent === this.under && standsAt(this, this.poses, 0) && this.holdsTheSame();
  }

  private holdsTheSame(): boolean {
    const { children, held } = this;
    if (children.length !== held.length) return false;
    for (let i = 0; i < children.length; i += 1) if (children[i] !== held[i]) return false;
    return true;
  }

  private keep(): void {
    const { children } = this;
    if (!this.holdsTheSame()) {
      this.held = children.slice();
      this.poses = unposed(1 + children.filter((child) => !(child instanceof EntityObject)).length);
    }
    this.under = this.parent;
    keepPose(this, this.poses, 0);
    let at = 0;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child === undefined || child instanceof EntityObject) continue;
      at += POSE;
      keepPose(child, this.poses, at);
    }
    this.placed += 1;
  }
}

/** Room for `count` poses, none of them any object's: what is not a number equals none. */
function unposed(count: number): number[] {
  return new Array<number>(count * POSE).fill(Number.NaN);
}

/** Whether an object's pose is all that places it. */
function placedByPose(object: Object3D): boolean {
  return object.matrixAutoUpdate && object.matrixWorldAutoUpdate && object.pivot === null;
}

/** Whether an object's pose is the one kept at `at`, and places it. */
function standsAt(object: Object3D, poses: readonly number[], at: number): boolean {
  const { position, quaternion, scale } = object;
  return (
    placedByPose(object) &&
    poses[at] === position.x &&
    poses[at + 1] === position.y &&
    poses[at + 2] === position.z &&
    poses[at + 3] === quaternion.x &&
    poses[at + 4] === quaternion.y &&
    poses[at + 5] === quaternion.z &&
    poses[at + 6] === quaternion.w &&
    poses[at + 7] === scale.x &&
    poses[at + 8] === scale.y &&
    poses[at + 9] === scale.z
  );
}

/**
 * Keeps the pose an object has just been walked at — none, where something else
 * placed it —, and raises three's mark on it, which three lowers each time it
 * computes a world matrix: still up at the next walk, nobody has computed this
 * one since, at a pose left again.
 */
function keepPose(object: Object3D, poses: number[], at: number): void {
  const { position, quaternion, scale } = object;
  poses[at] = placedByPose(object) ? position.x : Number.NaN;
  poses[at + 1] = position.y;
  poses[at + 2] = position.z;
  poses[at + 3] = quaternion.x;
  poses[at + 4] = quaternion.y;
  poses[at + 5] = quaternion.z;
  poses[at + 6] = quaternion.w;
  poses[at + 7] = scale.x;
  poses[at + 8] = scale.y;
  poses[at + 9] = scale.z;
  object.matrixWorldNeedsUpdate = true;
}

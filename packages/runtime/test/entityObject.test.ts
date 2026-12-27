import {
  Bone,
  Box3,
  BoxGeometry,
  BufferAttribute,
  DirectionalLight,
  Group,
  Matrix4,
  Mesh,
  Object3D,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Scene,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { EntityObject } from '../src/EntityObject';

/*
 * A frame's walk passes over what has not moved, and an object passed over
 * wrongly is drawn where it no longer is, with nothing to say so. So three's own
 * walk is the reference: one graph made twice, of `EntityObject`s and of plain
 * groups, given the same moves, and every matrix of the two compared to the bit.
 * A version of three that reads more than a pose to place an object, as it once
 * began to read a pivot, fails here.
 */

/** One object of the graph, and its double in three's own. */
interface Twin {
  readonly ours: Object3D;
  readonly theirs: Object3D;
}

const twin = (make: () => Object3D): Twin => ({ ours: make(), theirs: make() });

/** The same call on an object and on its double. */
function both({ ours, theirs }: Twin, act: (object: Object3D, side: 'ours' | 'theirs') => void): void {
  act(ours, 'ours');
  act(theirs, 'theirs');
}

function hang(child: Twin, under: Twin): void {
  under.ours.add(child.ours);
  under.theirs.add(child.theirs);
}

function release(child: Twin): void {
  child.ours.removeFromParent();
  child.theirs.removeFromParent();
}

/** A world's scene, which nothing moves, and three's as it comes. */
function stage(): Twin {
  const scene = twin(() => new Scene());
  scene.ours.matrixAutoUpdate = false;
  scene.ours.matrixWorldAutoUpdate = false;
  return scene;
}

/** How many of a graph's objects stand elsewhere than three's own walk puts them. */
function apart(scene: Twin): number {
  const theirs: Object3D[] = [];
  scene.theirs.traverse((object) => theirs.push(object));
  let index = 0;
  let wrong = 0;
  scene.ours.traverse((object) => {
    const expected = theirs[index]?.matrixWorld.elements ?? [];
    index += 1;
    if (!object.matrixWorld.elements.every((element, i) => element === expected[i])) wrong += 1;
  });
  expect(index).toBe(theirs.length);
  return wrong;
}

/** Walks both, as a frame does, and answers how many objects are apart. */
function walked(scene: Twin): number {
  scene.ours.updateMatrixWorld();
  scene.theirs.updateMatrixWorld();
  return apart(scene);
}

/** The same numbers at each run: a failure is one that can be looked at again. */
function numbers(seed: number): { next(): number; below(count: number): number; from<T>(all: readonly T[]): T } {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const below = (count: number): number => Math.floor(next() * count);
  return {
    next,
    below,
    from(all) {
      const chosen = all[below(all.length)];
      if (chosen === undefined) throw new Error('nothing to choose from');
      return chosen;
    },
  };
}

type Numbers = ReturnType<typeof numbers>;

/** What a component hangs under its entity: a mesh far more often than not, and each kind three walks its own way. */
function part(random: Numbers): Twin {
  const kind = random.next();
  if (kind < 0.7) return twin(() => new Mesh());
  if (kind < 0.76) return twin(() => new PointLight());
  if (kind < 0.82) {
    return twin(() => {
      const light = new DirectionalLight();
      light.add(light.target);
      return light;
    });
  }
  if (kind < 0.88) return twin(() => new PerspectiveCamera());
  if (kind < 0.94) {
    return twin(() => {
      const model = new Group();
      model.add(new Group().add(new Mesh()), new Mesh());
      return model;
    });
  }
  return twin(() => {
    const geometry = new BoxGeometry();
    const vertices = geometry.getAttribute('position').count;
    geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(vertices * 4), 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(vertices * 4).fill(0.25), 4));
    const skinned = new SkinnedMesh(geometry);
    const bone = new Bone();
    skinned.add(bone);
    skinned.bind(new Skeleton([bone]));
    return skinned;
  });
}

/** Another pose, or one part of it. */
function moved(random: Numbers): (object: Object3D) => void {
  const [x, y, z] = [random.next() * 9 + 1, random.next() * 9 + 1, random.next() * 9 + 1];
  const what = random.below(3);
  return (object) => {
    if (what === 0) object.position.set(x, y, z);
    else if (what === 1) object.rotation.set(x, y, z);
    else object.scale.set(x, y, z);
  };
}

/** What a script, physics or the editor asks of an object between two walks. */
function asked(random: Numbers): (object: Object3D) => void {
  const how = random.below(5);
  return (object) => {
    if (how === 0) object.getWorldPosition(new Vector3());
    else if (how === 1) object.updateWorldMatrix(true, true);
    else if (how === 2) object.updateWorldMatrix(false, false);
    else if (how === 3) object.updateMatrixWorld();
    else new Box3().setFromObject(object);
  };
}

/** A pose to put back as it was, to the bit. */
function pose(object: Object3D): () => void {
  const position = object.position.clone();
  const quaternion = object.quaternion.clone();
  const scale = object.scale.clone();
  return () => {
    object.position.copy(position);
    object.quaternion.copy(quaternion);
    object.scale.copy(scale);
  };
}

const isUnder = (object: Object3D, above: Object3D): boolean => {
  for (let at: Object3D | null = object; at !== null; at = at.parent) if (at === above) return true;
  return false;
};

describe('an entity’s object', () => {
  it('has three’s own matrices to the bit, whatever moved, was hung elsewhere or was asked for in between', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const random = numbers(seed);
      const scene = stage();
      const entities: Twin[] = [];
      const parts: Twin[] = [];
      for (let i = 0; i < 40; i += 1) {
        const entity: Twin = { ours: new EntityObject(), theirs: new Group() };
        hang(entity, i === 0 || random.next() < 0.4 ? scene : random.from(entities));
        entities.push(entity);
        for (let held = random.below(3); held > 0; held -= 1) {
          const made = part(random);
          both(made, moved(random));
          hang(made, entity);
          parts.push(made);
        }
      }
      expect(walked(scene)).toBe(0);

      for (let frame = 0; frame < 200; frame += 1) {
        for (let acts = random.below(5); acts > 0; acts -= 1) {
          const entity = random.from(entities);
          const any = random.next() < 0.5 ? entity : random.from(parts);
          const act = random.below(11);
          if (act <= 2) both(any, moved(random));
          else if (act === 3) both(any, asked(random));
          else if (act === 4) {
            // Left for another pose, asked for there, and back before the walk.
            const move = moved(random);
            const ask = asked(random);
            both(any, (object) => {
              const back = pose(object);
              move(object);
              ask(object);
              back();
            });
          } else if (act === 5) {
            const under = random.next() < 0.3 ? scene : random.from(entities);
            if (!isUnder(under.ours, entity.ours)) hang(entity, under);
          } else if (act === 6) {
            // Hung elsewhere, asked for there, and hung back before the walk.
            const home = entity.ours.parent === scene.ours ? scene : entities.find(({ ours }) => ours === entity.ours.parent);
            const under = random.from(entities);
            if (home === undefined || isUnder(under.ours, entity.ours)) continue;
            hang(entity, under);
            both(entity, asked(random));
            hang(entity, home);
          } else if (act === 7) {
            // A node of a model, a light's target, a bone.
            const node = { ours: any.ours.children[0], theirs: any.theirs.children[0] };
            if (node.ours === undefined || node.theirs === undefined) continue;
            both({ ours: node.ours, theirs: node.theirs }, moved(random));
          } else if (act === 8) {
            // Another in its place, at its pose.
            const gone = random.from(parts);
            const parent = gone.ours.parent === null ? undefined : entities.find(({ ours }) => ours === gone.ours.parent);
            if (parent === undefined) continue;
            const made = part(random);
            both(made, (object, side) => {
              const was = gone[side];
              object.position.copy(was.position);
              object.quaternion.copy(was.quaternion);
              object.scale.copy(was.scale);
            });
            release(gone);
            hang(made, parent);
            parts.splice(parts.indexOf(gone), 1, made);
          } else if (act === 9) {
            const pivot = random.next() < 0.5 ? null : new Vector3(random.next(), random.next(), random.next());
            both(any, (object) => void (object.pivot = pivot));
          } else {
            // A matrix written by hand, or back to the pose.
            const matrix = new Matrix4().makeTranslation(random.next(), random.next(), random.next());
            const byHand = any.ours.matrixAutoUpdate;
            both(any, (object) => {
              object.matrixAutoUpdate = !byHand;
              if (byHand) object.matrix.copy(matrix);
            });
          }
        }
        expect(walked(scene), `seed ${seed}, frame ${frame}`).toBe(0);
      }
    }
  });

  it('places a child put where another was, at the same pose', () => {
    const scene = stage();
    const [one, two]: Twin[] = [0, 1].map(() => ({ ours: new EntityObject(), theirs: new Group() }));
    if (one === undefined || two === undefined) throw new Error('no entities');
    both(one, (object) => object.position.setX(5));
    both(two, (object) => object.position.setX(-5));
    hang(one, scene);
    hang(two, scene);
    const [first, second] = [twin(() => new Mesh()), twin(() => new Mesh())];
    hang(first, one);
    hang(second, two);
    expect(walked(scene)).toBe(0);

    // Each in the other's place, both at their entity's origin.
    hang(first, two);
    hang(second, one);

    expect(walked(scene)).toBe(0);
  });

  it('is not mistaken by a pose it left, was asked at, and came back to', () => {
    const scene = stage();
    const parent: Twin = { ours: new EntityObject(), theirs: new Group() };
    const child: Twin = { ours: new EntityObject(), theirs: new Group() };
    const mesh = twin(() => new Mesh());
    hang(parent, scene);
    hang(child, parent);
    hang(mesh, child);
    expect(walked(scene)).toBe(0);

    for (const { ours, theirs } of [parent, child, mesh]) {
      for (const object of [ours, theirs]) {
        object.position.setX(3);
        // As physics asks for a body's pose, and lowers three's own mark.
        object.getWorldQuaternion(new Quaternion());
        object.position.setX(0);
      }
      expect(walked(scene)).toBe(0);
    }
  });

  it('walks each time what has a walk of its own', () => {
    let walks = 0;
    class Walked extends Object3D {
      override updateMatrixWorld(force?: boolean): void {
        walks += 1;
        super.updateMatrixWorld(force);
      }
    }
    const entity = new EntityObject().add(new Walked());

    for (let frame = 0; frame < 3; frame += 1) entity.updateMatrixWorld();

    expect(walks).toBe(3);
  });

  it('composes nothing while nothing moves, and what moved alone when something does', () => {
    const scene = new Scene();
    scene.matrixAutoUpdate = false;
    const entities = Array.from({ length: 3 }, () => new EntityObject().add(new Mesh()));
    scene.add(...entities);
    scene.updateMatrixWorld();
    const placed = entities.flatMap((entity) => [entity, ...entity.children]).map(({ matrixWorld }) => vi.spyOn(matrixWorld, 'multiplyMatrices'));

    scene.updateMatrixWorld();
    expect(placed.map((calls) => calls.mock.calls.length)).toEqual([0, 0, 0, 0, 0, 0]);

    entities[1]?.position.setX(1);
    scene.updateMatrixWorld();
    scene.updateMatrixWorld();
    expect(placed.map((calls) => calls.mock.calls.length)).toEqual([0, 0, 1, 1, 0, 0]);
  });

  it('counts each time it, or a mesh right under it, is placed again', () => {
    const [entity, mesh, light] = [new EntityObject(), new Mesh(), new DirectionalLight()];
    light.add(light.target);
    entity.add(mesh, light);
    const since = (): number => {
      const before = entity.placed;
      entity.updateMatrixWorld();
      return entity.placed - before;
    };
    expect(since()).toBe(1);
    expect(since()).toBe(0);

    entity.position.setX(1);
    expect(since()).toBe(1);
    mesh.scale.setScalar(2);
    expect(since()).toBe(1);

    // Asked for where it stands, as the selection's box asks each frame.
    new Box3().setFromObject(entity);
    expect(since()).toBe(0);
    // No mesh is placed by a light.
    light.position.setX(1);
    expect(since()).toBe(0);

    // Under a parent that moved, it is placed again.
    const parent = new EntityObject().add(entity);
    parent.updateMatrixWorld();
    const before = entity.placed;
    parent.position.setX(1);
    parent.updateMatrixWorld();
    expect(entity.placed - before).toBe(1);
  });
});

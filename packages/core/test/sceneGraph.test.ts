import { describe, expect, it } from 'vitest';
import { assertDefined } from '../src/assert';
import { unwrap } from '../src/decoded';
import { fixedId } from '../src/ids';
import { createEntity, type EntityTemplate } from '../src/scene/entity';
import {
  cloneSubtree,
  dropSubtree,
  insertEntity,
  linkEntity,
  removeSubtree,
  removeSubtrees,
  reparentEntity,
  sweepLists,
  unlinkEntity,
  validateHierarchy,
  type ListsToSweep,
} from '../src/scene/graph';
import { collectDescendants, cycles, firstShown, hierarchyOrder, isAncestorOf } from '../src/scene/query';
import { decodeScene, serializeScene } from '../src/scene/serialization';
import * as samples from '../../../test/samples/core';
import { nest, sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * The hierarchy is stored three times over — `child.entity.parent`, `parent.entity.children[]`
 * and `scene.rootOrder` — which is what makes reparenting O(1) and immer patches
 * shallow. Until this module existed the only thing checking that the three
 * agreed was `repairHierarchy`, at load time, so an edit that broke an edge
 * stayed broken until the next open quietly healed it.
 *
 * Every function refuses rather than corrupts, and returns rather than throws:
 * they run inside immer producers, where an exception leaves the draft
 * half-applied and the message reaches nobody.
 */

/** A parent with one child, the smallest shape that has an edge to break. */
function pair(): { parent: EntityTemplate; child: EntityTemplate } {
  const parent = createEntity('Parent');
  const child = createEntity('Child');
  child.entity.parent = parent.entity.id;
  parent.entity.children = [child.entity.id];
  return { parent, child };
}

describe('refusing an edit rather than corrupting the tree', () => {
  it('refuses a parent the document does not contain', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    // The hierarchy shows rows prefab expansion produced, and their ids
    // (`owner/local`) name nothing in the document. This is the defect exactly: the move
    // used to leave the cube with a parent that does not exist and in no
    // children list at all — gone from the tree, still drawn in the viewport.
    expect(reparentEntity(scene, cube.entity.id, fixedId('entity', 'someInstance/root'))).toBe(false);
    expect(scene.entities.get(cube.entity.id)?.parent).toBeNull();
    expect(scene.rootOrder).toContain(cube.entity.id);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('refuses to move an entity a prefab produced', () => {
    const parent = createEntity('Parent');
    const scene = sceneWith([parent]);

    // What a prefab places is not the scene's to move: the next expansion would
    // put it straight back where the asset says.
    expect(reparentEntity(scene, fixedId('entity', 'someInstance/root'), parent.entity.id)).toBe(false);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('refuses to reparent an entity under its own descendant', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);

    expect(reparentEntity(scene, parent.entity.id, child.entity.id)).toBe(false);
    expect(scene.entities.get(parent.entity.id)?.parent).toBeNull();
    expect(scene.entities.get(child.entity.id)?.parent).toBe(parent.entity.id);
  });

  it('refuses to make an entity its own parent', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    expect(reparentEntity(scene, cube.entity.id, cube.entity.id)).toBe(false);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('leaves the entity linked when the move is refused', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);

    // The point of checking before unlinking: a refusal found halfway through
    // would leave the entity in no list, which is the very state to avoid.
    reparentEntity(scene, child.entity.id, fixedId('entity', 'gone'));
    expect(scene.entities.get(parent.entity.id)?.children).toEqual([child.entity.id]);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('refuses to insert an id the document already holds', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    expect(insertEntity(scene, cube)).toBe(false);
    expect(scene.rootOrder).toEqual([cube.entity.id]);
  });

  it('refuses to insert under a parent that is not there, and adds nothing', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([]);

    expect(insertEntity(scene, cube, fixedId('entity', 'gone'))).toBe(false);
    // Half-inserted is worse than not inserted: an entity in the table and in no
    // list is exactly what nothing can reach.
    expect(scene.entities.get(cube.entity.id)).toBeUndefined();
    expect(validateHierarchy(scene)).toEqual([]);
  });
});

describe('moving entities about', () => {
  it('links at an index, and at the end by default', () => {
    const a = createEntity('A');
    const b = createEntity('B');
    const c = createEntity('C');
    const scene = sceneWith([a, b, c]);

    unlinkEntity(scene, c.entity.id);
    linkEntity(scene, c.entity.id, null, 1);
    expect(scene.rootOrder).toEqual([a.entity.id, c.entity.id, b.entity.id]);

    unlinkEntity(scene, c.entity.id);
    linkEntity(scene, c.entity.id, null, 99);
    expect(scene.rootOrder).toEqual([a.entity.id, b.entity.id, c.entity.id]);
  });

  it('moves between parents, updating all three copies of the edge', () => {
    const { parent, child } = pair();
    const other = createEntity('Other');
    const scene = sceneWith([parent, child, other]);

    expect(reparentEntity(scene, child.entity.id, other.entity.id)).toBe(true);
    expect(scene.entities.get(child.entity.id)?.parent).toBe(other.entity.id);
    expect(scene.entities.get(other.entity.id)?.children).toEqual([child.entity.id]);
    expect(scene.entities.get(parent.entity.id)?.children).toEqual([]);
    expect(scene.rootOrder).not.toContain(child.entity.id);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('unparents to the root', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);

    expect(reparentEntity(scene, child.entity.id, null)).toBe(true);
    expect(scene.rootOrder).toEqual([parent.entity.id, child.entity.id]);
    expect(validateHierarchy(scene)).toEqual([]);
  });
});

describe('removing a subtree', () => {
  it('hands back every id it deleted, root first', () => {
    const { parent, child } = pair();
    const grandchild = createEntity('Grandchild');
    grandchild.entity.parent = child.entity.id;
    scenePush(child, grandchild);
    const scene = sceneWith([parent, child, grandchild]);

    const removed = removeSubtree(scene, parent.entity.id);

    // The caller needs the list: the selection is what holds onto ids of
    // entities that no longer exist.
    expect(removed).toHaveLength(3);
    expect(removed[0]).toBe(parent.entity.id);
    expect(new Set(removed)).toEqual(new Set([parent.entity.id, child.entity.id, grandchild.entity.id]));
    expect([...scene.entities.keys()]).toEqual([]);
    expect(scene.rootOrder).toEqual([]);
  });

  it('takes the entity out of its parent, not just out of the table', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);

    removeSubtree(scene, child.entity.id);
    expect(scene.entities.get(parent.entity.id)?.children).toEqual([]);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('refuses an id the document does not hold, and says so', () => {
    const scene = sceneWith([samples.boxEntity()]);
    expect(removeSubtree(scene, fixedId('entity', 'gone'))).toEqual([]);
    expect(removeSubtree(scene, fixedId('entity', 'someInstance/root'))).toEqual([]);
  });
});

describe('removing many at once', () => {
  it('takes a hundred of two hundred out of their list, the others left in their order', () => {
    const parent = createEntity('Parent');
    const children = Array.from({ length: 200 }, () => createEntity('Child'));
    const scene = sceneWith([nest(parent, ...children), ...children]);
    const going = parent.entity.children.filter((_, index) => index % 2 === 0);
    const staying = parent.entity.children.filter((_, index) => index % 2 === 1);

    expect(removeSubtrees(scene, going)).toEqual(going);

    expect(scene.entities.get(parent.entity.id)?.children).toEqual(staying);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('says once each what went, an entity named after its parent or before it', () => {
    for (const named of ['parent first', 'child first']) {
      const { parent, child } = pair();
      const other = createEntity('Other');
      const scene = sceneWith([parent, child, other]);
      const ids = [parent.entity.id, child.entity.id];
      if (named === 'child first') ids.reverse();

      expect(removeSubtrees(scene, ids)).toEqual(ids);

      expect(scene.rootOrder).toEqual([other.entity.id]);
      expect(validateHierarchy(scene)).toEqual([]);
    }
  });
});

/* A running world's: a game destroys one entity a call, and the lists are swept once, at the frame's pass. */
describe('dropping, then sweeping the lists', () => {
  it('passes over what was dropped and is still named', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);
    const toSweep: ListsToSweep = new Map();

    expect(dropSubtree(scene, child.entity.id, toSweep)).toEqual([child.entity.id]);

    expect(collectDescendants(scene, parent.entity.id)).toEqual([]);
    expect(dropSubtree(scene, parent.entity.id, toSweep)).toEqual([parent.entity.id]);
    expect(dropSubtree(scene, parent.entity.id, toSweep)).toEqual([]);
    sweepLists(scene, toSweep);
    expect(scene.rootOrder).toEqual([]);
    expect(toSweep.size).toBe(0);
  });

  it('leaves one linked again since where it was linked last', () => {
    const [a, b, c] = [createEntity('A'), createEntity('B'), createEntity('C')];
    const scene = sceneWith([a, b, c]);
    const toSweep: ListsToSweep = new Map();

    dropSubtree(scene, a.entity.id, toSweep);
    dropSubtree(scene, b.entity.id, toSweep);
    insertEntity(scene, a);
    insertEntity(scene, b, c.entity.id);
    sweepLists(scene, toSweep);

    expect(scene.rootOrder).toEqual([c.entity.id, a.entity.id]);
    expect(scene.entities.get(c.entity.id)?.children).toEqual([b.entity.id]);
    expect(validateHierarchy(scene)).toEqual([]);
  });
});

describe('cloning a subtree', () => {
  it('copies the whole tree under fresh ids', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);

    const copyId = cloneSubtree(scene, parent.entity.id, null, 'Parent (1)');
    const copy = copyId === null ? undefined : scene.entities.get(copyId);

    expect(copy?.name).toBe('Parent (1)');
    expect(copy?.children).toHaveLength(1);
    expect(copy?.children[0]).not.toBe(child.entity.id);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('names only the root, leaving descendants as they were', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);

    const copyId = cloneSubtree(scene, parent.entity.id, null, 'Parent (1)');
    const childCopyId = copyId === null ? undefined : scene.entities.get(copyId)?.children[0];

    // What Unity and Blender do. Renaming every node was also how the copy paid
    // O(N) per cloned entity for a fresh name.
    expect(childCopyId === undefined ? undefined : scene.entities.get(childCopyId)?.name).toBe('Child');
  });

  it('copies deeply, so editing the copy does not reach the original', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    const copyId = cloneSubtree(scene, cube.entity.id, null, 'Copy');
    const copy = copyId === null ? undefined : scene.entities.get(copyId);
    if (copy) copy.transform.position[0] = 42;

    expect(scene.entities.get(cube.entity.id)?.transform.position[0]).toBe(0);
  });
});

/*
 * `validateHierarchy` is wired as a DEV assertion after every mutation, so these
 * are the messages a future regression will print. The documents are broken by
 * hand: writing them in the shape a bug produces is the only way to know the
 * check would have caught it.
 */
describe('the order of the Hierarchy', () => {
  /** A hall with a lamp, itself with a bulb, and a chair; a yard with a tree. Held in another order, as a file read by id holds them. */
  function rooms() {
    const [hall, lamp, bulb, chair, yard, tree] = [
      samples.boxEntity('Hall'),
      samples.boxEntity('Lamp'),
      samples.boxEntity('Bulb'),
      createEntity('Chair'),
      createEntity('Yard'),
      samples.boxEntity('Tree'),
    ];
    nest(hall, nest(lamp, bulb), chair);
    nest(yard, tree);
    const scene = sceneWith([tree, bulb, yard, chair, lamp, hall]);
    scene.rootOrder = [hall.entity.id, yard.entity.id];
    return { scene, hall, lamp, bulb, chair, yard, tree };
  }

  it('is each root in turn, its children under it, whatever order the table is in', () => {
    const { scene } = rooms();
    const names = hierarchyOrder(scene).map((id) => scene.entities.get(id)?.name);
    expect(names).toEqual(['Hall', 'Lamp', 'Bulb', 'Chair', 'Yard', 'Tree']);
  });

  it('ends with what no root reaches, and passes over an id the table lacks', () => {
    const { scene, yard, tree } = rooms();
    scene.rootOrder = [fixedId('entity', 'gone'), tree.entity.id];
    const order = hierarchyOrder(scene);
    expect(order[0]).toBe(tree.entity.id);
    expect(new Set(order)).toEqual(new Set(scene.entities.keys()));
    expect(order.indexOf(yard.entity.id)).toBeGreaterThan(0);
  });

  it('says which entity shown holds a type first', () => {
    const { scene, hall, lamp, bulb, tree } = rooms();
    const first = () => firstShown(scene, samples.boxType.id);
    expect(first()).toBe(hall.entity.id);

    // Another one of the type above it, and the same one once it is hidden.
    reparentEntity(scene, tree.entity.id, null, 0);
    expect(first()).toBe(tree.entity.id);
    tree.entity.visible = false;
    expect(first()).toBe(hall.entity.id);

    // Everything under what is hidden is hidden with it.
    hall.entity.visible = false;
    expect(first()).toBeNull();
    reparentEntity(scene, bulb.entity.id, null);
    expect(first()).toBe(bulb.entity.id);
    expect(lamp.entity.visible).toBe(true);

    expect(firstShown(scene, samples.relayType.id)).toBeNull();
  });
});

describe('validating a document broken by hand', () => {
  it('is silent on a sound one', () => {
    const { parent, child } = pair();
    expect(validateHierarchy(sceneWith([parent, child]))).toEqual([]);
  });

  it('names an entity that is in no list at all', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    scene.rootOrder = [];

    // The shape it produced, and the reason it was invisible: unreachable from
    // `rootOrder`, so the hierarchy does not draw it, while the binder still does.
    expect(validateHierarchy(scene)).toEqual([
      expect.stringContaining('in no children list and not in rootOrder'),
    ]);
  });

  it('names a parent that does not list its child back', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);
    assertDefined(scene.entities.get(parent.entity.id), 'the parent').children = [];

    expect(validateHierarchy(scene).join('\n')).toContain('which does not list it');
  });

  it('names a dangling child reference', () => {
    const parent = createEntity('Parent');
    parent.entity.children = [fixedId('entity', 'ghost')];
    const scene = sceneWith([parent]);

    expect(validateHierarchy(scene).join('\n')).toContain('not in the table');
  });

  it('catches an entity held by two lists', () => {
    const { parent, child } = pair();
    const scene = sceneWith([parent, child]);
    scene.rootOrder.push(child.entity.id);

    expect(validateHierarchy(scene).join('\n')).toContain('appears in 2 lists');
  });

  it('catches a cycle, which dangling-reference checks cannot see', () => {
    const a = createEntity('A');
    const b = createEntity('B');
    a.entity.parent = b.entity.id;
    b.entity.children = [a.entity.id];
    b.entity.parent = a.entity.id;
    a.entity.children = [b.entity.id];
    const scene = sceneWith([a, b]);

    // Every edge points at an entity that exists, which is why `repairHierarchy`
    // never found one by filtering.
    expect(validateHierarchy(scene).join('\n')).toContain('cycle:');
    expect(cycles(scene)).toHaveLength(1);
  });
});

describe('walking a document that contains a cycle', () => {
  it('does not hang', () => {
    const a = createEntity('A');
    const b = createEntity('B');
    a.entity.parent = b.entity.id;
    b.entity.children = [a.entity.id];
    b.entity.parent = a.entity.id;
    a.entity.children = [b.entity.id];
    const scene = sceneWith([a, b]);

    // Reachable by hand-editing a file. An editor that freezes on open is worse
    // than one that shows the file repaired.
    expect(collectDescendants(scene, a.entity.id)).toEqual([b.entity.id]);
    expect(isAncestorOf(scene, fixedId('entity', 'nobody'), a.entity.id)).toBe(false);
  });

  it('is repaired on load rather than refused', () => {
    const a = createEntity('A');
    const b = createEntity('B');
    a.entity.parent = b.entity.id;
    b.entity.children = [a.entity.id];
    b.entity.parent = a.entity.id;
    a.entity.children = [b.entity.id];

    // At load the document is already this shape on disk, so healing is right
    // here and refusing is not: the alternative is a project that will not open.
    const loaded = unwrap(decodeScene(registries, serializeScene(registries, sceneWith([a, b]))), 'Scene file');

    expect(validateHierarchy(loaded)).toEqual([]);
    expect(loaded.rootOrder.length).toBeGreaterThan(0);
  });
});

/** Parents `child` under `parent`, both ways, so the fixture stays consistent. */
function scenePush(parent: EntityTemplate, child: EntityTemplate): void {
  child.entity.parent = parent.entity.id;
  parent.entity.children = [...parent.entity.children, child.entity.id];
}

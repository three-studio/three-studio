import {
  componentsOfType,
  type ComponentId,
  type ComponentTypeId,
  type EntityId,
  type Registry,
  type SceneDoc,
} from '@three-studio/core';
import type { EntityOverlay } from '../../components/registry';
import type { ConsoleService } from '../../services/console';
import type { SceneBinder } from '@three-studio/runtime';
import { Group, type Object3D } from 'three/webgpu';
import type { ComponentHelper, HelperHandle } from './ComponentHelper';

/** One mounted annotation, and what it was built against. */
interface Mounted {
  /** Whose helper mounted it: what is taken down with a helper set aside. */
  readonly type: ComponentTypeId;
  readonly handle: HelperHandle;
  /**
   * The object the system had built at mount time. A system answering
   * `'remount'` hands back a different one, and comparing identity is how that
   * reaches here — there is no event, and there does not need to be one.
   */
  readonly source: Object3D;
}

/** Entity id and component id, which is what identifies one annotation. */
type Key = string;

const keyOf = (entityId: EntityId, componentId: ComponentId): Key => `${entityId}/${componentId}`;

/**
 * Mounts three's helpers on the selection, and takes them down when it changes.
 *
 * Only while selected, which is the whole reason this is not part of the binder:
 * a scene with two hundred lights drawing two hundred cones is unreadable, and
 * the question a helper answers — *what does this one cover* — is only ever
 * asked about the thing being edited.
 *
 * It knows nothing about any component type. It pairs what is mounted against
 * what the selection now holds, by component id, and hands each pair to the
 * helper filed under its type — the same shape as `Reconciler`, one layer up and
 * with far less to own.
 */
export class SelectionHelpers {
  readonly root = new Group();

  /**
   * The four types that annotate anything, out of the thirteen that answer.
   *
   * Built from the declarations rather than listed here: a type that gains a
   * helper says so in its own folder, and this file does not change. No cast is
   * needed to widen the values — `mount` is a method, so TypeScript keeps its
   * parameter bivariant. See `ComponentHelper`.
   *
   * A helper whose `mount` or `update` throws leaves this map for the window,
   * its annotations taken down, said once: a type's helper is called each
   * frame, and one that threw at a frame would throw at every one after it,
   * taking the edit view's frame down each time.
   */
  private readonly helpers: Map<ComponentTypeId, ComponentHelper>;
  private readonly mounted = new Map<Key, Mounted>();

  constructor(
    private readonly binder: SceneBinder,
    overlays: Registry<ComponentTypeId, EntityOverlay>,
    private readonly console: ConsoleService,
  ) {
    this.root.name = 'SelectionHelpers';
    this.helpers = new Map(
      overlays.values().flatMap(({ id, helper }) => (helper === null ? [] : [[id, helper()] as const])),
    );
  }

  /**
   * Call every frame with the current selection.
   *
   * Every lookup is against a component table restricted to the selected ids, so
   * the cost is the size of the selection rather than the size of the scene.
   */
  update(scene: SceneDoc, selection: readonly EntityId[]): void {
    const live = new Set<Key>();

    for (const [type, helper] of this.helpers) {
      // In place, not through `contained`: this runs each frame, and a closure
      // per type per frame would be garbage on the path that never throws.
      try {
        this.updateType(scene, selection, type, helper, live);
      } catch (error) {
        this.setAside(type, error);
      }
    }

    for (const [key, entry] of [...this.mounted]) {
      if (!live.has(key)) this.drop(key, entry);
    }
  }

  private updateType(
    scene: SceneDoc,
    selection: readonly EntityId[],
    type: ComponentTypeId,
    helper: ComponentHelper,
    live: Set<Key>,
  ): void {
    const table = componentsOfType(scene, type);
    for (const entityId of selection) {
      const held = table.get(entityId);
      if (!held) continue;

      for (const [componentId, component] of held) {
        const key = keyOf(entityId, componentId);
        live.add(key);

        // The first object a component built. A light and a camera each build
        // exactly one; a system that ever builds several would need to say
        // which one is the subject, and none does today.
        // The object the component's system built, or — for a type whose
        // system builds nothing — the entity's own container. An audio source
        // is the case: it holds a voice, not an `Object3D`, and before this
        // fallback its gizmo could never mount. The container's identity is
        // stable for as long as the entity is, so the "rebuild when the source
        // changes" rule below still means what it meant.
        const source = this.binder.objectsFor(entityId, componentId)[0] ?? this.binder.containerFor(entityId);
        if (!source) continue;

        const existing = this.mounted.get(key);
        if (existing) {
          if (existing.source === source) {
            existing.handle.update(component, scene);
            continue;
          }
          // The system rebuilt: a different light `kind`, a different camera
          // projection. The annotation points at an object nothing draws.
          this.drop(key, existing);
        }

        const handle = helper.mount(component, source);
        // `null` is a real answer — an ambient light has no shape. Not
        // recorded, so nothing is taken down and nothing is retried per frame
        // beyond one failed `mount`.
        if (!handle) continue;
        for (const object of handle.objects) this.root.add(object);
        this.mounted.set(key, { type, handle, source });
        handle.update(component, scene);
      }
    }
  }

  /** A helper that threw: out for the window, what it mounted taken down, said once. */
  private setAside(type: ComponentTypeId, error: unknown): void {
    this.helpers.delete(type);
    this.console.fault({ kind: 'helper', id: type }, error);
    for (const [key, entry] of [...this.mounted]) {
      if (entry.type !== type) continue;
      try {
        this.drop(key, entry);
      } catch {
        // Its `dispose` threw too: the fault is said already, and the objects
        // are detached before it is called.
        this.mounted.delete(key);
      }
    }
  }

  dispose(): void {
    for (const [key, entry] of [...this.mounted]) this.drop(key, entry);
    this.root.clear();
  }

  private drop(key: Key, entry: Mounted): void {
    for (const object of entry.handle.objects) object.removeFromParent();
    entry.handle.dispose();
    this.mounted.delete(key);
  }
}

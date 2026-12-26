import RAPIER from '@dimforge/rapier3d-compat';

/** By the page's global object, so that the module holds no start of its own. */
const starts = new WeakMap<object, Promise<void>>();

/**
 * Starts Rapier, once a page, whoever asks: asked twice at once, `RAPIER.init`
 * put a second memory in place of the first, and the first world's next step
 * threw `memory access out of bounds`. A start that failed is forgotten, for
 * the next Play to ask again.
 */
export function startSolver(): Promise<void> {
  const asked = starts.get(globalThis);
  if (asked !== undefined) return asked;
  const started = start();
  starts.set(globalThis, started);
  started.catch(() => starts.delete(globalThis));
  return started;
}

/**
 * Rapier is WebAssembly, instantiated before anything of it is touched; the
 * `-compat` build inlines it, so there is no file to serve.
 *
 * Then one step of a world nobody sees, in which a ball touches a box: V8
 * compiles each function the first time it is called, and a game's first step
 * took 33 ms, against 0.5 for the next. Paid for here, while a scene loads.
 */
async function start(): Promise<void> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.createCollider(RAPIER.ColliderDesc.cuboid(1, 1, 1));
  world.createCollider(RAPIER.ColliderDesc.ball(1), world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()));
  world.step();
  world.free();
}

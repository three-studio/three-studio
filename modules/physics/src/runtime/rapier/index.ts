/*
 * The solver physics runs on: Rapier, behind plain values. This folder is the
 * only one that imports it and the only place in the sources that names it, so
 * another engine is this folder written again; this file is its only way in.
 * `test/architecture.test.ts` holds both.
 *
 * Rapier's own objects are in private fields. Between the folder's classes, a
 * static `rapierOf` reads them. What is gone — a body, a collider, a character
 * — reads as nothing, and is written nothing.
 */
export { SolverBody } from './body';
export type { ColliderBuild, SolverCollider } from './collider';
export type { SolverEnds, SolverJoint } from './joint';
export type { QueryHit, QueryScope } from './queries';
export type { PrimitiveShape } from './shapes';
export { Solver, type SolverStats } from './solver';
export { startSolver } from './start';

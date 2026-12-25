import type { JointComponent } from '@three-studio/physics/core';
import type { JointHandle } from './PhysicsApi';
import { holdingPose, type EntityPose } from './pose';
import type { SolverBody } from './rapier/body';
import { SolverJoint, type SolverEnds } from './rapier/joint';
import type { RapierWorld } from './rapier/world';

/**
 * A Joint the world made, and the handle behaviours and scripts reach it by. It
 * holds two bodies, or nothing — its Connected Body gone, both sides on one
 * body, an end not made yet —, and a patch builds it again in place: a handle
 * kept from the start drives the joint that replaced the first.
 */
export class Joint implements JointHandle {
  private holding: SolverJoint | null = null;

  constructor(
    private readonly world: RapierWorld,
    /** Its Joint as last applied, when made and by each patch since. */
    public component: JointComponent,
    /**
     * Its entity's world pose and scale when it was made, which its anchor and
     * axis are read against, then and each time it is built again.
     */
    private readonly placed: EntityPose,
    ends: SolverEnds | null,
  ) {
    this.remake(component, ends);
  }

  /** Whether it holds two bodies. */
  get holds(): boolean {
    return this.holding !== null;
  }

  /** Whether `body` is one of the two it holds. */
  holdsBody(body: SolverBody): boolean {
    return this.holding !== null && (this.holding.ends.other === body || this.holding.ends.own === body);
  }

  /**
   * Built again between these two bodies when they are not the two it holds: a
   * body it needs was made, or one it held was taken away. Holding the same
   * two, it is left as it is, its motor and its handle with it.
   */
  reEnd(ends: SolverEnds | null): void {
    const held = this.holding?.ends;
    if (held?.other === ends?.other && held?.own === ends?.own) return;
    this.remake(this.component, ends);
  }

  /**
   * Built again from `component` between these two bodies, as placed when each
   * was made, or holding nothing.
   *
   * Whatever the field: the solver changes some of them in place and not the
   * others, and the frames need the poses the joint was built at either way. So
   * a spring stiffened pulls its anchor back to where it was built, and a hinge
   * given another anchor turns about it as if it had been there from the
   * start: a body carried since is pulled to where the joint now holds it.
   */
  remake(component: JointComponent, ends: SolverEnds | null): void {
    this.holding?.remove();
    this.component = component;
    this.holding = ends && new SolverJoint(this.world, component, ends, holdingPose(this.placed, component));
  }

  get position(): number {
    return this.holding?.position ?? 0;
  }

  get motorEnabled(): boolean {
    return this.holding?.motor?.enabled ?? false;
  }

  set motorEnabled(enabled: boolean) {
    if (typeof enabled === 'boolean') this.holding?.drive({ enabled });
  }

  get motorSpeed(): number {
    return this.holding?.motor?.speed ?? 0;
  }

  set motorSpeed(speed: number) {
    if (Number.isFinite(speed)) this.holding?.drive({ speed });
  }

  get motorMaxForce(): number {
    return this.holding?.motor?.maxForce ?? 0;
  }

  set motorMaxForce(maxForce: number) {
    if (Number.isFinite(maxForce) && maxForce >= 0) this.holding?.drive({ maxForce });
  }
}

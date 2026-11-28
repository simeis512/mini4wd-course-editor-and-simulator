import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { Machine } from './machine';

// Roller thrust angles (#178). A roller whose shaft leans top forward rolls
// a little down the fence as it runs and holds the machine down; leant
// back, it lifts it. Turning rollers on joints run too slowly on the
// course's fences, so the rollers stay the fixed balls they are and the
// hold-down is added as a force at each roller from how hard the fence
// pushes it (#125: the workaround, research/rapier/climb.test.ts on branch
// test/125-rapier-phenomena).

/** The fence's grip along a roller's shaft, as a share of its push (#125, provisional: unmeasured). */
export const THRUST_GRIP = 0.3;
/** The angle from which the grip is all there is: less leans in proportion (#125, provisional), radians. */
export const FULL_THRUST = (2 * Math.PI) / 180;
/** How quickly the fence's push is followed, s: it comes in sharp one-step knocks (#125, provisional). */
const PUSH_SMOOTHING = 0.005;

/** The force holding the machine down at a roller, N (negative lifts it): from the fence's push on it, N, and its thrust angle. */
export function thrustForce(push: number, thrust: number): number {
  if (push <= 0 || thrust === 0) return 0;
  return Math.sign(thrust) * THRUST_GRIP * push * Math.min(1, Math.abs(thrust) / FULL_THRUST);
}

const down = new Vector3();
const q = new Quaternion();

/** The thrust of a machine's leant rollers on a course's fences; with none leant, it does nothing. */
export class RollerThrust {
  /** The leant rollers: their place in the machine's colliders, and their angle. */
  private rollers: { collider: RAPIER.Collider; thrust: number }[];
  private byHandle = new Map<number, number>();
  /** Each leant roller's fence push, N, smoothed while it touches. */
  private push: number[];
  private queue: RAPIER.EventQueue | null = null;

  constructor(
    private machine: Machine,
    /** The colliders the rollers lean on: the fences. */
    private fences: ReadonlySet<number>,
  ) {
    // The chassis box first, then the rollers in the spec's order.
    this.rollers = machine.spec.rollers.flatMap((r, k) => (r.thrust ? [{ collider: machine.colliders[k + 1], thrust: r.thrust }] : []));
    this.push = this.rollers.map(() => 0);
    this.rollers.forEach(({ collider }, i) => {
      this.byHandle.set(collider.handle, i);
      collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      collider.setContactForceEventThreshold(0);
    });
    if (this.rollers.length) this.queue = new RAPIER.EventQueue(true);
  }

  /** The event queue the world's step should fill, or undefined when no roller leans. */
  get events(): RAPIER.EventQueue | undefined {
    return this.queue ?? undefined;
  }

  /** Before a step: push the machine down (or up) at each leant roller by its fence's last push. */
  apply(): void {
    if (!this.queue) return;
    const body = this.machine.body;
    // Forces added at a point bring a torque with them: clear both (#125).
    body.resetForces(true);
    body.resetTorques(true);
    const r = body.rotation();
    down.set(0, -1, 0).applyQuaternion(q.set(r.x, r.y, r.z, r.w));
    this.rollers.forEach(({ collider, thrust }, i) => {
      const f = thrustForce(this.push[i], thrust);
      if (f !== 0) body.addForceAtPoint({ x: down.x * f, y: down.y * f, z: down.z * f }, collider.translation(), true);
    });
  }

  /** After a step: take in how hard the fences pushed each leant roller. */
  read(dt: number): void {
    if (!this.queue) return;
    const now = this.push.map(() => 0);
    this.queue.drainContactForceEvents((e) => {
      const [a, b] = [e.collider1(), e.collider2()];
      if (!this.fences.has(a) && !this.fences.has(b)) return;
      const i = this.byHandle.get(a) ?? this.byHandle.get(b);
      if (i !== undefined) now[i] += e.totalForceMagnitude();
    });
    const k = Math.min(1, dt / PUSH_SMOOTHING);
    // Smoothed only while touching: off the fence there is no push (#125, Codex review).
    now.forEach((v, i) => (this.push[i] = v > 0 ? this.push[i] + (v - this.push[i]) * k : 0));
  }

  /** The total thrust force now, N, down +: for tests and graphs. */
  total(): number {
    return this.rollers.reduce((sum, { thrust }, i) => sum + thrustForce(this.push[i], thrust), 0);
  }

  free(): void {
    this.queue?.free();
  }
}

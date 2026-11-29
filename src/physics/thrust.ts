import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { Machine } from './machine';

// The fence's grip along each roller's shaft (#178, #184). A roller pressed
// on a fence grips it along its shaft too: the grip stops the roller sliding
// up or down the fence, whatever its angle. A roller whose shaft leans top
// forward rolls a little down the fence as it runs, so its grip is at rest
// only when the machine sinks at v·sin(angle); held at its height, the fence
// pulls it down. Leant back, it lifts. Upright, it only holds the height it
// has. The grip runs along the leant shaft, so holding the machine down
// also pulls it back: the hold-down is paid for out of its speed. Checked
// against a MuJoCo machine with turning rollers
// (/mnt/project-files/research/thrust-mujoco/, #184).
//
// Turning rollers on joints run too slowly on the course's fences, so the
// rollers stay the fixed balls they are and the grip is added as a force at
// each roller from how hard the fence pushes it (#125: the workaround,
// research/rapier/climb.test.ts on branch test/125-rapier-phenomena).

/** The fence's grip along a roller's shaft, as a share of its push (#125, provisional: unmeasured). */
export const THRUST_GRIP = 0.3;
/** The slide along the shaft from which the grip is all there is: less grips in proportion, m/s (#184, provisional: in MuJoCo it is all there by about 1° at 5 m/s, 5·sin 1° ≈ 0.09). */
export const FULL_SLIP = 0.1;
/** How quickly the fence's push is followed, s: it comes in sharp one-step knocks (#125, provisional). */
const PUSH_SMOOTHING = 0.005;

/**
 * The force holding the machine down at a roller, N (negative lifts it).
 * push: the fence's push on it, N. thrust: its angle, radians, top forward +.
 * forward, up: how fast the roller runs forward and climbs, m/s, in the machine's axes.
 * stop: the largest force that only just stops its slide in one step, N (no cap when omitted).
 */
export function thrustForce(push: number, thrust: number, forward: number, up: number, stop = Infinity): number {
  if (push <= 0) return 0;
  // Its slide up the shaft: how fast it climbs past the speed it would roll at.
  const slide = up * Math.cos(thrust) + forward * Math.sin(thrust);
  const grip = THRUST_GRIP * push * Math.max(-1, Math.min(1, slide / FULL_SLIP));
  return Math.max(-stop, Math.min(stop, grip));
}

const down = new Vector3();
const ahead = new Vector3();
const along = new Vector3();
const arm = new Vector3();
const q = new Quaternion();
const qi = new Quaternion();
const frame = new Quaternion();

/** How much of the stopping force each touching roller may take in one step: half, for the fence's own push back (#184, provisional). */
const STOP_SHARE = 0.5;

/** 1 / the body's mass felt at a point pushed along its own down axis: its mass and its turning, 1/kg. */
function invMassDown(body: RAPIER.RigidBody, at: RAPIER.Vector, rotation: Quaternion): number {
  const c = body.worldCom();
  qi.copy(rotation).invert();
  // The lever in the body's axes, crossed with its down (0, -1, 0): (r.z, 0, -r.x).
  arm.set(at.x - c.x, at.y - c.y, at.z - c.z).applyQuaternion(qi);
  arm.set(arm.z, 0, -arm.x);
  const f = body.principalInertiaLocalFrame();
  arm.applyQuaternion(frame.set(f.x, f.y, f.z, f.w).invert());
  const inv = body.invPrincipalInertia();
  return 1 / body.mass() + arm.x * arm.x * inv.x + arm.y * arm.y * inv.y + arm.z * arm.z * inv.z;
}

/** The fences' grip along the shafts of a machine's rollers: it holds their height, and leant ones push down or lift. */
export class RollerThrust {
  /** The rollers: their colliders, and their angles. */
  private rollers: { collider: RAPIER.Collider; thrust: number }[];
  private byHandle = new Map<number, number>();
  /** Each roller's fence push, N, smoothed while it touches. */
  private push: number[];
  /** Each roller's last force along its shaft, N, down +. */
  private force: number[];
  /** Its part pulling the machine back, N (#184). */
  private back: number[];
  private queue: RAPIER.EventQueue;

  constructor(
    private machine: Machine,
    /** The colliders the rollers lean on: the fences. */
    private fences: ReadonlySet<number>,
  ) {
    // The chassis box first, then the rollers in the spec's order.
    this.rollers = machine.spec.rollers.map((r, k) => ({ collider: machine.colliders[k + 1], thrust: r.thrust ?? 0 }));
    this.push = this.rollers.map(() => 0);
    this.force = this.rollers.map(() => 0);
    this.back = this.rollers.map(() => 0);
    this.rollers.forEach(({ collider }, i) => {
      this.byHandle.set(collider.handle, i);
      collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      collider.setContactForceEventThreshold(0);
    });
    this.queue = new RAPIER.EventQueue(true);
  }

  /** The event queue the world's step should fill. */
  get events(): RAPIER.EventQueue {
    return this.queue;
  }

  /**
   * Before a step of dt: push the machine down (or up) at each roller by its fence's grip.
   * lane: which way the lane runs under it, world; the fences follow it over crests and dips (#184).
   */
  apply(dt: number, lane?: { x: number; y: number; z: number }): void {
    const body = this.machine.body;
    // Forces added at a point bring a torque with them: clear both (#125).
    body.resetForces(true);
    body.resetTorques(true);
    const r = body.rotation();
    q.set(r.x, r.y, r.z, r.w);
    down.set(0, -1, 0).applyQuaternion(q);
    ahead.set(0, 0, 1).applyQuaternion(q);
    // Up and down the fence: square to the way the lane runs, so riding over a crest is no slide.
    if (lane && lane.x * lane.x + lane.y * lane.y + lane.z * lane.z > 0) {
      along.set(lane.x, lane.y, lane.z).normalize();
      if (along.dot(ahead) < 0) along.negate();
      down.addScaledVector(along, -down.dot(along)).normalize();
      ahead.copy(along);
    }
    // Shared between the touching rollers, no more than stops the slide in one step.
    const touching = this.push.filter((p) => p > 0).length;
    this.rollers.forEach(({ collider, thrust }, i) => {
      this.force[i] = 0;
      this.back[i] = 0;
      if (this.push[i] <= 0) return;
      const at = collider.translation();
      const v = body.velocityAtPoint(at);
      const forward = v.x * ahead.x + v.y * ahead.y + v.z * ahead.z;
      const up = -(v.x * down.x + v.y * down.y + v.z * down.z);
      const stop = (STOP_SHARE * Math.abs(up * Math.cos(thrust) + forward * Math.sin(thrust))) / (dt * touching * invMassDown(body, at, q));
      const f = thrustForce(this.push[i], thrust, forward, up, stop);
      this.force[i] = f;
      // Along the leant shaft, not straight down: holding down costs a pull back of f·sin(angle) (#184).
      const [c, b] = [f * Math.cos(thrust), f * Math.sin(thrust)];
      this.back[i] = b;
      if (f !== 0) body.addForceAtPoint({ x: down.x * c - ahead.x * b, y: down.y * c - ahead.y * b, z: down.z * c - ahead.z * b }, at, true);
    });
  }

  /** After a step of dt: take in how hard the fences pushed each roller. */
  read(dt: number): void {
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

  /** The total grip force at the last step, N, down +: for tests and graphs. */
  total(): number {
    return this.force.reduce((sum, f) => sum + f, 0);
  }

  /** How hard the grips pull the machine back at the last step, N: what holding down costs (#184). */
  drag(): number {
    return this.back.reduce((sum, b) => sum + b, 0);
  }

  free(): void {
    this.queue.free();
  }
}

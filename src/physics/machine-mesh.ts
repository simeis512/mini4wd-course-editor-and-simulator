import * as THREE from 'three';
import { rideHeight, wheelPoints, wheelTyres, type MachineSpec } from './machine-spec';

// How the machine looks in the 3D view (#27): its chassis box, tyres and
// rollers, in millimetres like the course, with its origin at the chassis
// box's middle as in the physics.

/** Orange, to stand out on white, red and blue roads. */
const COLORS = { chassis: '#ff8a1f', tyre: '#1b1d22', roller: '#e8e8e8', damper: '#d4b040', brake: '#f4f4f4', weight: '#8a8f99', body: '#6f9be0' };
/** How solid the body box looks: enough to see the chassis through it (cosmetic, #176). */
const BODY_OPACITY = 0.45;

/** Millimetres in a metre: the spec is in metres. */
const M = 1000;

function mesh(geometry: THREE.BufferGeometry, color: string): THREE.Mesh {
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
}

/** Which part a mesh draws, and its place among those parts in the spec (for picking and highlighting, #174). */
export type MachinePartKind = 'chassis' | 'tyre' | 'roller' | 'damper' | 'brake' | 'weight' | 'body';
export interface MachinePart {
  kind: MachinePartKind;
  index: number;
}

function tag<T extends THREE.Object3D>(o: T, kind: MachinePartKind, index: number): T {
  o.userData.part = { kind, index } satisfies MachinePart;
  return o;
}

/** The part a mesh of `buildMachineMesh` draws, if any. */
export const partOf = (o: THREE.Object3D): MachinePart | null => (o.userData.part as MachinePart | undefined) ?? null;

/** The machine drawn from its spec; its tyres are children named `tyre` that `spinTyres` turns. */
export function buildMachineMesh(spec: MachineSpec): THREE.Group {
  const g = new THREE.Group();
  g.name = 'machine';
  const [w, h, l] = spec.size;
  g.add(tag(mesh(new THREE.BoxGeometry(w * M, h * M, l * M), COLORS.chassis), 'chassis', 0));
  const tyres = wheelTyres(spec);
  wheelPoints(spec).forEach(([x, , z], i) => {
    const { radius, width } = tyres[i];
    const t = mesh(new THREE.CylinderGeometry(radius * M, radius * M, width * M, 24).rotateZ(Math.PI / 2), COLORS.tyre);
    t.name = 'tyre';
    tag(t, 'tyre', i);
    t.userData.radius = radius;
    // Axles a tyre's radius above the road.
    t.position.set(x * M, (radius - rideHeight(spec)) * M, z * M);
    g.add(t);
  });
  for (const [i, r] of spec.rollers.entries()) {
    const roller = tag(mesh(new THREE.CylinderGeometry(r.radius * M, r.radius * M, r.height * M, 20), COLORS.roller), 'roller', i);
    roller.position.set(r.at[0] * M, (r.at[1] - rideHeight(spec)) * M, r.at[2] * M);
    // Its shaft leant top forward by the thrust angle (#178).
    roller.rotation.x = r.thrust ?? 0;
    g.add(roller);
  }
  // Mass dampers (#32): the ones that ride their shafts are named for `liftDampers`, in order.
  for (const [i, d] of (spec.dampers ?? []).entries()) {
    const s = d.shape;
    const shape = s.kind === 'cylinder' ? new THREE.CylinderGeometry(s.radius * M, s.radius * M, s.height * M, 20) : new THREE.BoxGeometry(...s.size.map((v) => v * M));
    const damper = tag(mesh(shape, COLORS.damper), 'damper', i);
    damper.name = d.stroke > 0 ? 'damper' : 'damper-fixed';
    damper.position.set(d.at[0] * M, (d.at[1] - rideHeight(spec)) * M, d.at[2] * M);
    damper.userData.rest = damper.position.y;
    g.add(damper);
  }
  for (const [i, b] of (spec.brakes ?? []).entries()) {
    const pad = tag(mesh(new THREE.BoxGeometry(b.size[0] * M, BRAKE_DRAWN, b.size[1] * M), COLORS.brake), 'brake', i);
    pad.position.set(b.at[0] * M, b.at[1] * M + BRAKE_DRAWN / 2 - rideHeight(spec) * M, b.at[2] * M);
    g.add(pad);
  }
  for (const [i, w] of (spec.weights ?? []).entries()) {
    const weight = tag(mesh(new THREE.SphereGeometry(WEIGHT_DRAWN, 12, 8), COLORS.weight), 'weight', i);
    weight.position.set(w.at[0] * M, (w.at[1] - rideHeight(spec)) * M, w.at[2] * M);
    g.add(weight);
  }
  if (spec.body) {
    const b = spec.body;
    const box = tag(mesh(new THREE.BoxGeometry(...b.size.map((v) => v * M)), COLORS.body), 'body', 0);
    Object.assign(box.material as THREE.MeshStandardMaterial, { transparent: true, opacity: BODY_OPACITY, depthWrite: false });
    box.position.set(b.at[0] * M, (b.at[1] - rideHeight(spec)) * M, b.at[2] * M);
    g.add(box);
  }
  return g;
}

/** Drawn thickness of a brake pad, and radius of a fixed weight, mm (cosmetic). */
const BRAKE_DRAWN = 2;
const WEIGHT_DRAWN = 3;

/** Put the riding mass dampers this far up their shafts, mm (`Run.damperLifts`). */
export function liftDampers(g: THREE.Group, lifts: readonly number[]): void {
  let i = 0;
  for (const c of g.children) if (c.name === 'damper') c.position.y = (c.userData.rest as number) + (lifts[i++] ?? 0);
}

/** Shadow: how much wider and longer than the chassis, how dark right under it, and how high above the road it has faded away, mm (cosmetic, #99). */
const SHADOW = { wide: 1.7, long: 1.3, dark: 0.55, fade: 150 };
/** How far above the road the shadow lies, mm: clear of the road without seeming to float. */
const SHADOW_LIFT = 0.5;

/** A soft round blot, dark in the middle and gone at the edge, made without a canvas. */
function blotTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const r2 = ((2 * x + 1) / size - 1) ** 2 + ((2 * y + 1) / size - 1) ** 2;
      data[(y * size + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - r2) ** 2);
    }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

/**
 * A blurred round shadow for under the machine (#99, owner 2026-10-26: no
 * shadow maps), lying flat in its own XZ plane; `placeShadow` puts it on
 * the road.
 */
export function buildShadow(spec: MachineSpec): THREE.Mesh {
  const [w, , l] = spec.size;
  const geometry = new THREE.PlaneGeometry(w * M * SHADOW.wide, l * M * SHADOW.long).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color: 0x000000, map: blotTexture(), transparent: true, depthWrite: false });
  const shadow = new THREE.Mesh(geometry, material);
  shadow.name = 'shadow';
  shadow.renderOrder = 1;
  return shadow;
}

/** How dark the shadow is with the chassis middle `height` mm above the ground under it: fading as the machine flies. */
export function shadowStrength(spec: MachineSpec, height: number): number {
  const above = Math.max(0, height - rideHeight(spec) * M);
  return SHADOW.dark * Math.max(0, 1 - above / SHADOW.fade);
}

/**
 * Lay the shadow on the ground under a machine at `position` facing
 * `quaternion` (course mm), along the way it faces; hidden over nothing.
 */
export function placeShadow(
  shadow: THREE.Mesh,
  spec: MachineSpec,
  position: THREE.Vector3,
  quaternion: THREE.Quaternion,
  ground: { point: THREE.Vector3; normal: THREE.Vector3 } | null,
): void {
  shadow.visible = !!ground;
  if (!ground) return;
  const up = ground.normal;
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion);
  forward.addScaledVector(up, -forward.dot(up));
  // Pointing straight into the ground: any way along it will do.
  if (forward.lengthSq() < 1e-6) forward.set(1, 0, 0).addScaledVector(up, -up.x);
  forward.normalize();
  const side = new THREE.Vector3().crossVectors(up, forward);
  shadow.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, forward));
  shadow.position.copy(ground.point).addScaledVector(up, SHADOW_LIFT);
  (shadow.material as THREE.MeshBasicMaterial).opacity = shadowStrength(spec, position.distanceTo(ground.point));
}

/** Turn the tyres to how far the machine has run, mm. */
export function spinTyres(g: THREE.Group, spec: MachineSpec, distance: number): void {
  for (const c of g.children) if (c.name === 'tyre') c.rotation.x = distance / (((c.userData.radius as number | undefined) ?? spec.tyreRadius) * M);
}

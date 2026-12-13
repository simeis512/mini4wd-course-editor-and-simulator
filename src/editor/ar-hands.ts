import * as THREE from 'three';
import { floorTurn } from './ar-pose';
import type { ArPanel } from './ar-panel';

/** How far a pointer's ray is drawn when it meets nothing, m (cosmetic). */
const RAY_LENGTH = 1.5;

/** What pinches (or controller triggers) in the room ask for. */
export interface ArHandHandlers {
  /** The floor height the course stands on (scene m), or null while it is not put down. */
  floorY(): number | null;
  /** A pinch that is not on the panel ended (`select`): put the course down. */
  onSelect(): void;
  /** The floor under a held pinch moved from one point to another (scene m). */
  onDrag(from: THREE.Vector3, to: THREE.Vector3): void;
  /** Two held pinches turned by this much about the up axis (radians) around a floor point. */
  onTwist(turn: number, centre: THREE.Vector3): void;
}

/** A pinch being held off the panel, with the floor point under its ray. */
interface Hold {
  source: XRInputSource;
  at: THREE.Vector3 | null;
}

/**
 * Hands and controllers in glasses and headsets (#148), where the page's
 * overlay and touch gestures are not available: each pointer's ray is
 * drawn, a pinch on the panel presses its button, a pinch on the floor
 * puts the course down, and a held pinch drags the course; two held
 * pinches turn it, like the two-finger twist on a phone (`ArGestures`).
 */
export class ArHands {
  private rays: THREE.Line[] = [];
  private dots: THREE.Mesh[] = [];
  private holds: Hold[] = [];
  private session: XRSession | null = null;

  constructor(
    private scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer,
    private panel: ArPanel,
    private handlers: ArHandHandlers,
  ) {}

  start(session: XRSession): void {
    this.session = session;
    this.holds = [];
    session.addEventListener('selectstart', this.onSelectStart);
    session.addEventListener('selectend', this.onSelectEnd);
    session.addEventListener('select', this.onSelect);
  }

  stop(): void {
    this.session?.removeEventListener('selectstart', this.onSelectStart);
    this.session?.removeEventListener('selectend', this.onSelectEnd);
    this.session?.removeEventListener('select', this.onSelect);
    this.session = null;
    this.holds = [];
    for (const o of [...this.rays, ...this.dots]) o.visible = false;
  }

  /** Draw the rays, light up the button pointed at, and move the course for held pinches; call each frame. */
  update(frame: XRFrame): void {
    if (!this.session) return;
    let hover: string | null = null;
    let n = 0;
    for (const source of this.session.inputSources) {
      const ray = this.rayOf(frame, source);
      if (!ray) continue;
      const hit = this.panel.pick(ray);
      if (hit?.id) hover = hit.id;
      const end = hit?.point ?? ray.at(RAY_LENGTH, new THREE.Vector3());
      this.drawRay(n++, ray.origin, end, !!hit);
    }
    for (let i = n; i < this.rays.length; i++) this.rays[i].visible = this.dots[i].visible = false;
    this.panel.setHover(hover);

    const y = this.handlers.floorY();
    if (y === null) return;
    const before = this.holds.map((h) => h.at);
    const after = this.holds.map((h) => {
      const ray = this.rayOf(frame, h.source);
      return ray ? ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3()) : null;
    });
    if (this.holds.length >= 2 && before[0] && before[1] && after[0] && after[1]) {
      const from = before[0].clone().add(before[1]).multiplyScalar(0.5);
      const to = after[0].clone().add(after[1]).multiplyScalar(0.5);
      this.handlers.onDrag(from, to);
      this.handlers.onTwist(floorTurn(before[0], before[1], after[0], after[1]), to);
    } else if (this.holds.length === 1 && before[0] && after[0]) {
      this.handlers.onDrag(before[0], after[0]);
    }
    this.holds.forEach((h, i) => (h.at = after[i]));
  }

  private onSelectStart = (e: XRInputSourceEvent): void => {
    const ray = this.rayOf(e.frame, e.inputSource);
    if (!ray || this.panel.pick(ray)) return;
    if (this.handlers.floorY() === null) return;
    this.holds.push({ source: e.inputSource, at: null });
  };

  private onSelectEnd = (e: XRInputSourceEvent): void => {
    this.holds = this.holds.filter((h) => h.source !== e.inputSource);
  };

  private onSelect = (e: XRInputSourceEvent): void => {
    const ray = this.rayOf(e.frame, e.inputSource);
    const hit = ray && this.panel.pick(ray);
    if (hit?.id) this.panel.press(hit.id);
    else if (!hit) this.handlers.onSelect();
  };

  /** The pointing ray of an input source in scene m, or null when it cannot be told. */
  private rayOf(frame: XRFrame, source: XRInputSource): THREE.Ray | null {
    const space = this.renderer.xr.getReferenceSpace();
    const pose = space && frame.getPose(source.targetRaySpace, space);
    if (!pose) return null;
    const m = new THREE.Matrix4().fromArray(pose.transform.matrix);
    const origin = new THREE.Vector3().setFromMatrixPosition(m);
    const direction = new THREE.Vector3(0, 0, -1).transformDirection(m);
    return new THREE.Ray(origin, direction);
  }

  private drawRay(i: number, from: THREE.Vector3, to: THREE.Vector3, onPanel: boolean): void {
    if (!this.rays[i]) {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), RAY_MATERIAL);
      line.frustumCulled = false;
      line.renderOrder = 11;
      const dot = new THREE.Mesh(DOT_GEOMETRY, DOT_MATERIAL);
      dot.renderOrder = 11;
      this.scene.add(line, dot);
      this.rays[i] = line;
      this.dots[i] = dot;
    }
    const line = this.rays[i];
    line.geometry.setFromPoints([from, to]);
    line.visible = true;
    this.dots[i].position.copy(to);
    this.dots[i].visible = onPanel;
  }
}

// Seen over the panel and never hidden by real things.
const RAY_MATERIAL = new THREE.LineBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.7, depthTest: false });
const DOT_GEOMETRY = new THREE.SphereGeometry(0.006, 12, 8);
const DOT_MATERIAL = new THREE.MeshBasicMaterial({ color: 0x3fa9ff, depthTest: false });

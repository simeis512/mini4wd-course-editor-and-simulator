import * as THREE from 'three';
import { headingOf } from './ar-pose';
import { boxAt, flowRows, panelBehind, type Box } from './ar-panel-layout';

/** Lines of text at the top of the panel, by element id; shown while the element and its parents are. */
const TEXTS = ['ar-status', 'ar-run-status'];
/** The AR overlay's buttons the panel repeats, in order; pressing one on the panel clicks the real one. */
const BUTTONS = [
  'ar-exit',
  'ar-replace',
  'ar-turn-left',
  'ar-turn-right',
  'ar-scale',
  'ar-depth',
  'ar-occlusion',
  'ar-run-toggle',
  'ar-run-play',
  'ar-run-reset',
  'ar-run-lane',
  'ar-run-speed',
];

/** Panel picture width, px, and the width it is shown at, m (#148, provisional: to be tried on the XREAL Aura). */
const PIXELS = 1024;
const WIDTH = 0.42;
/** Where the panel stands from the eyes: this far ahead and this far below, m (provisional). */
const AHEAD = 0.55;
const BELOW = 0.22;
/** The panel comes round in front again once the view turns this far from it, radians (provisional). */
const FOLLOW_LIMIT = THREE.MathUtils.degToRad(40);
/** Share of the way to its new place the panel moves each frame (cosmetic). */
const FOLLOW_EASE = 0.12;

const PAD = 24;
const FONT = 34;
const LINE = 44;
const ROW = 76;
const GAP = 14;

/**
 * The AR controls as a board floating in the room, for glasses and
 * headsets that cannot show the page over the view (no dom-overlay, #148).
 * It repeats the overlay's text and buttons from the page itself, so the
 * phone and the glasses share one set of handlers; a pinch on a button
 * clicks the page's button. It stays a little below the eyes and comes
 * round in front when the view turns far from it.
 */
export class ArPanel {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private canvas = document.createElement('canvas');
  private texture: THREE.CanvasTexture;
  private boxes: { id: string; box: Box }[] = [];
  /** What was last drawn, so the picture is redrawn only on a change. */
  private drawn = '';
  private hover: string | null = null;
  private placed = false;
  private target = new THREE.Vector3();
  private targetYaw = 0;

  constructor(scene: THREE.Scene) {
    this.canvas.width = PIXELS;
    this.canvas.height = 256;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    // Over everything, as the page's overlay is on a phone, and never hidden by real things.
    const material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Show the panel, placed afresh in front of the eyes at the next frame. */
  show(): void {
    this.placed = false;
    this.drawn = '';
    this.mesh.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
    this.hover = null;
  }

  /** Follow the eyes (pose in scene m) and redraw if the page's controls changed; call each frame. */
  update(eye: THREE.Vector3, look: THREE.Quaternion): void {
    if (!this.mesh.visible) return;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(look);
    const viewYaw = headingOf(forward);
    if (!this.placed || panelBehind(this.targetYaw, viewYaw, FOLLOW_LIMIT)) {
      this.targetYaw = viewYaw;
      this.target.set(Math.sin(viewYaw), 0, Math.cos(viewYaw)).multiplyScalar(AHEAD).add(eye);
      this.target.y = eye.y - BELOW;
    }
    if (this.placed) this.mesh.position.lerp(this.target, FOLLOW_EASE);
    else this.mesh.position.copy(this.target);
    this.placed = true;
    this.mesh.lookAt(eye);
    this.draw();
  }

  /** The page button under a ray, or null; also where the ray meets the panel (for the pointer's dot). */
  pick(ray: THREE.Ray): { id: string | null; point: THREE.Vector3 } | null {
    if (!this.mesh.visible) return null;
    const hit = new THREE.Raycaster(ray.origin, ray.direction).intersectObject(this.mesh)[0];
    if (!hit?.uv) return null;
    const x = hit.uv.x * this.canvas.width;
    const y = (1 - hit.uv.y) * this.canvas.height;
    const i = boxAt(
      this.boxes.map((b) => b.box),
      x,
      y,
    );
    return { id: i >= 0 ? this.boxes[i].id : null, point: hit.point };
  }

  /** Light up the button being pointed at. */
  setHover(id: string | null): void {
    this.hover = id;
  }

  /** Press the page's button as a tap would. */
  press(id: string): void {
    const el = document.getElementById(id) as HTMLButtonElement | null;
    if (el && shown(el) && !el.disabled) el.click();
  }

  private draw(): void {
    const texts = TEXTS.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el && shown(el) && !!el.textContent);
    const buttons = BUTTONS.map((id) => document.getElementById(id) as HTMLButtonElement | null).filter(
      (el): el is HTMLButtonElement => !!el && shown(el),
    );
    const key = JSON.stringify([texts.map((t) => t.textContent), buttons.map((b) => [b.id, b.textContent, b.disabled]), this.hover]);
    if (key === this.drawn) return;
    this.drawn = key;

    const g = this.canvas.getContext('2d')!;
    g.font = `${FONT}px sans-serif`;
    const inner = PIXELS - PAD * 2;
    const lines = texts.flatMap((t) => wrap(g, t.textContent ?? '', inner));
    const top = PAD + lines.length * LINE + (lines.length ? GAP : 0);
    const boxes = flowRows(
      buttons.map((b) => g.measureText(b.textContent ?? '').width + 40),
      inner,
      ROW,
      GAP,
      top,
    ).map((b) => ({ ...b, x: b.x + PAD }));
    this.boxes = buttons.map((b, i) => ({ id: b.id, box: boxes[i] }));
    const last = boxes[boxes.length - 1];
    const height = Math.ceil((last ? last.y + last.h : top) + PAD);

    // Resizing the canvas clears it and its settings.
    this.canvas.height = height;
    g.font = `${FONT}px sans-serif`;
    g.fillStyle = 'rgba(0, 0, 0, 0.72)';
    roundRect(g, 0, 0, PIXELS, height, 28);
    g.fill();
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    lines.forEach((line, i) => g.fillText(line, PAD, PAD + LINE * (i + 0.5)));
    this.boxes.forEach(({ id, box }, i) => {
      const disabled = buttons[i].disabled;
      g.fillStyle = id === this.hover && !disabled ? '#3fa9ff' : 'rgba(255, 255, 255, 0.16)';
      roundRect(g, box.x, box.y, box.w, box.h, 18);
      g.fill();
      g.fillStyle = disabled ? 'rgba(255, 255, 255, 0.45)' : '#fff';
      g.textAlign = 'center';
      g.fillText(buttons[i].textContent ?? '', box.x + box.w / 2, box.y + box.h / 2);
      g.textAlign = 'left';
    });
    // A new size needs a new texture on the GPU.
    this.texture.dispose();
    this.texture.needsUpdate = true;
    this.mesh.scale.set(WIDTH, (WIDTH * height) / PIXELS, 1);
  }
}

/** Whether an element and all its parents are shown. */
function shown(el: HTMLElement): boolean {
  for (let e: HTMLElement | null = el; e && e.id !== 'ar-overlay'; e = e.parentElement) if (e.hidden) return false;
  return true;
}

/** Break text into lines no wider than `width`, character by character (Japanese has no spaces). */
function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const ch of text) {
    if (line && g.measureText(line + ch).width > width) {
      lines.push(line);
      line = '';
    }
    line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

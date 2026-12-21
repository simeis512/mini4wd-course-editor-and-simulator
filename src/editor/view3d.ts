import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { followOwnPointers } from './orbit-pointers';
import type { Clash } from '../course/clash';
import { portKey, sameJoint, type Layout } from '../course/course';
import { GLOBAL_SPEC } from '../course/catalog';
import { MM } from '../course/mesh';
import { pictureTiles } from '../course/share-image';
import { HOSE_DIAMETER } from '../course/stoppers';
import { ArMode } from './ar';
import { grabs, TAP_SLOP, type DragHandlers, type PickHandlers, type Selection } from './selection';
import { blink, drawShortMark, type EditorView, type RunMarks } from './view';
import { perfSpan } from './perf';
import { disposeGeometries } from './resources';
import { CourseMeshes } from './meshes3d';
import { FenceFade } from './fence-fade';
import {
  outlineOf,
  MARKER_GEOMETRY,
  MARKER_OPEN,
  MARKER_SELECTED,
  MARKER_SPLIT,
  MARKER_JOINT,
  MARKER_INTENDED,
  CLASH_MARK_SIZE,
  CLASH_MATERIALS,
  HANDLE_GEOMETRY,
  HANDLE,
  jointMark,
  stackSprite,
  STACK_MARK_SIZE,
  MARKER_PICK_HEIGHT,
  RUN_LEVEL,
  highlighted,
  unhighlighted,
} from './marks3d';
import { hitAt, marksNear, raycaster, type PickState } from './pick3d';
import { cyclePick, markStacks, stackLabel } from './mark-pick';

const BACKGROUND = new THREE.Color(0x1b1d22);
/** Largest side of one tile of a big picture, px. provisional: well inside what phones can draw (#198). */
const SNAPSHOT_TILE = 2048;

/**
 * 3D orbit view of the course, with AR (WebXR) for viewing only. Dragging
 * the selected piece moves it across the level it was grabbed at; any other
 * drag orbits the camera.
 */
export class OrbitView implements EditorView {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.01, 200);
  private controls: OrbitControls;
  private grid = new THREE.GridHelper(10, 100, 0x555555, 0x333333);
  /** Course in millimetres, scaled to metres. */
  private root = new THREE.Group();
  private pieces: THREE.Group[] = [];
  /** The start line, timer and stoppers (#56, #53). */
  private props: THREE.Group[] = [];
  private stoppersShown = true;
  private meshes = new CourseMeshes(this.root);
  private markers = new THREE.Group();
  /** Outlines of the selected piece (solid) and the pieces joined to it (dashed), as in the 2D view. */
  private outlines = new THREE.Group();
  private layout: Layout | null = null;
  private active = false;
  private updating = false;
  private pending: { layout: Layout; selection: Selection } | null = null;
  private downAt: { x: number; y: number } | null = null;
  /** A piece being dragged: the level plane it moves on and where it was grabbed (course mm). */
  private moving: { plane: THREE.Plane; from: THREE.Vector3; dragged: boolean } | null = null;
  private selection: Selection = null;
  private ar: ArMode;
  /** Puts the camera back where it was before AR. */
  private restoreCamera: (() => void) | null = null;
  private runMarks: RunMarks | null = null;
  /** Materials of the pieces a raise would move, which blink. */
  private runMaterials = new Set<THREE.MeshStandardMaterial>();
  /** The count shown at the end of a short run. */
  private shortMark: THREE.Sprite | null = null;
  /** Marks where pieces are in each other's way. */
  private clashMarks = new THREE.Group();
  private picking = true;
  private machine: THREE.Object3D | null = null;
  private fenceFade = new FenceFade();
  /** Called before each frame is drawn, as by the running machine. */
  private ticker: (() => void) | null = null;

  constructor(
    private container: HTMLElement,
    private handlers: PickHandlers & DragHandlers,
  ) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true }); // stencil: joint marks (marks3d)
    renderer.setPixelRatio(window.devicePixelRatio);
    // Clear to transparent so the camera feed shows through in AR.
    renderer.setClearColor(0x000000, 0);
    renderer.xr.enabled = true;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene.background = BACKGROUND;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 4, 1);
    this.scene.add(sun);
    // Just under the road so the grid does not show through it.
    this.grid.position.y = -0.005;
    this.scene.add(this.grid);
    this.root.scale.setScalar(MM);
    this.root.add(this.markers);
    this.root.add(this.outlines);
    this.root.add(this.clashMarks);
    this.scene.add(this.root);

    this.camera.position.set(2, 2.5, -2);
    this.controls = new OrbitControls(this.camera);
    followOwnPointers(this.controls);
    this.controls.connect(renderer.domElement);
    // Middle drag moves the camera (as in most 3D tools); the wheel still zooms.
    this.controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
    this.controls.addEventListener('change', () => this.handlers.onViewChange?.());

    this.ar = new ArMode(renderer, container, this.root, this.scene, {
      onStart: () => {
        // AR moves the camera with the phone, so keep where it was for afterwards.
        const before = this.camera.clone();
        const target = this.controls.target.clone();
        this.restoreCamera = () => {
          this.camera.copy(before);
          this.controls.target.copy(target);
          this.camera.updateProjectionMatrix();
          this.controls.update();
        };
        this.scene.background = null;
        this.grid.visible = false;
        this.controls.enabled = false;
        // AR is for looking at the course only, so the editing marks stay in the 3D view.
        this.markers.visible = this.outlines.visible = this.clashMarks.visible = false;
      },
      machine: () => this.machine?.getObjectByName('machine') ?? null,
      onEnd: () => {
        this.scene.background = BACKGROUND;
        this.grid.visible = true;
        this.controls.enabled = true;
        this.markers.visible = this.picking;
        this.outlines.visible = this.clashMarks.visible = true;
        this.restoreCamera?.();
        this.restoreCamera = null;
        // Keep the loop matching the current view now the session is over.
        this.setActive(this.active);
      },
    });

    const el = renderer.domElement;
    // Capture on the container so a drag on the selected piece starts before
    // the orbit controls see the pointer.
    container.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true });
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => {
      const tap = this.downAt !== null && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) <= TAP_SLOP;
      if (this.moving) {
        const dragged = this.moving.dragged;
        this.moving = null;
        this.handlers.onDragEnd(dragged);
        if (dragged) {
          this.downAt = null;
          return;
        }
      }
      if (tap) this.pick(e);
      this.downAt = null;
    });
    el.addEventListener('pointercancel', () => {
      if (this.moving) this.handlers.onDragEnd(false);
      this.moving = null;
      this.downAt = null;
    });
    new ResizeObserver(() => this.resize()).observe(container);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.resize();
    // Never stop the loop while an AR session is running.
    const run = active || this.renderer.xr.isPresenting;
    this.renderer.setAnimationLoop(run ? (_, frame) => this.render(frame) : null);
  }

  /** Picking, dragging and the editing marks on or off; the camera still orbits (off while the machine runs, #27). */
  setPicking(on: boolean): void {
    this.picking = on;
    this.markers.visible = on && !this.renderer.xr.isPresenting;
  }

  /** Look from `eye` at `target` (course mm) with the orbit controls off, or hand the camera back to them (#28). */
  aim(view: { eye: THREE.Vector3; target: THREE.Vector3 } | null): void {
    // In AR the phone is the camera (#99).
    if (this.renderer.xr.isPresenting) return;
    this.controls.enabled = !view;
    if (!view) return;
    this.root.updateMatrixWorld();
    this.camera.position.copy(this.root.localToWorld(view.eye.clone()));
    this.controls.target.copy(this.root.localToWorld(view.target.clone()));
  }

  /** See through the fences between the camera and `points` (course mm), or none (#136). */
  seeThrough(points: THREE.Vector3[] | null): void {
    const on = points && !this.renderer.xr.isPresenting;
    this.root.updateMatrixWorld();
    this.fenceFade.update(this.pieces, this.camera.position, on ? points.map((p) => this.root.localToWorld(p.clone())) : null);
  }

  /** Call `tick` before each frame is drawn, in AR too, or stop (#99). */
  onFrame(tick: (() => void) | null): void {
    this.ticker = tick;
  }

  /** Show a machine running on the course (#27), in course mm, or take it away. */
  setMachine(object: THREE.Object3D | null): void {
    if (this.machine) this.root.remove(this.machine);
    this.machine = object;
    if (object) this.root.add(object);
  }

  private onDown(e: PointerEvent): void {
    if (e.target !== this.renderer.domElement || this.renderer.xr.isPresenting || !this.picking) return;
    this.downAt = { x: e.clientX, y: e.clientY };
    const sel = this.selection;
    if (!sel || !e.isPrimary || e.button !== 0) return;
    const hit = this.hitAt(e);
    if (!hit || !grabs(sel, hit.target) || !this.handlers.onDragStart(hit.target!)) return;
    e.stopPropagation();
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.moving = {
      plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y),
      from: this.root.worldToLocal(hit.point.clone()),
      dragged: false,
    };
  }

  private onMove(e: PointerEvent): void {
    const m = this.moving;
    if (!m || !this.downAt) return;
    if (!m.dragged && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) <= TAP_SLOP) return;
    const at = this.raycaster(e).ray.intersectPlane(m.plane, new THREE.Vector3());
    if (!at) return;
    m.dragged = true;
    const p = this.root.worldToLocal(at);
    this.handlers.onDragMove(p.x - m.from.x, p.z - m.from.z, e.shiftKey);
  }

  setData(layout: Layout, selection: Selection): void {
    if (this.updating) {
      this.pending = { layout, selection };
      return;
    }
    perfSpan('view3d', () => this.updateData(layout, selection));
  }

  beginUpdate(): void {
    this.updating = true;
  }

  endUpdate(): void {
    this.updating = false;
    const pending = this.pending;
    this.pending = null;
    if (pending) this.setData(pending.layout, pending.selection);
  }

  private updateData(layout: Layout, selection: Selection): void {
    this.selection = selection;
    if (layout !== this.layout) {
      this.layout = layout;
      this.pieces = this.meshes.update(layout);
      this.props = this.meshes.props;
      this.showStoppers();
    }
    // The selected start line, timer or stopper glows as a piece does.
    for (const g of this.props) {
      const prop = g.userData.prop;
      const on = prop.kind === selection?.kind && (prop.kind !== 'stopper' || (selection?.kind === 'stopper' && selection.index === prop.index));
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = on ? highlighted(o.material, 2) : unhighlighted(o.material);
      });
    }
    // The selected piece glows; the pieces joined to it (which move with it) glow faintly.
    const group = selection?.kind === 'piece' ? layout.group[selection.index] : -1;
    this.pieces.forEach((g, i) => {
      const level = selection?.kind === 'piece' && selection.index === i ? 2 : layout.group[i] === group ? 1 : 0;
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = level ? highlighted(o.material, level) : unhighlighted(o.material);
      });
    });
    this.markRun();
    disposeGeometries(this.outlines);
    this.outlines.clear();
    if (selection?.kind === 'piece') {
      layout.pieces.forEach((pc, i) => {
        if (layout.group[i] !== group) return;
        for (const line of outlineOf(pc, i, i === selection.index)) this.outlines.add(line);
      });
    }
    for (const o of this.markers.children) if (o instanceof THREE.Sprite) o.material.dispose();
    this.markers.clear();
    const split = new Set(layout.split.map(portKey));
    const intended = new Set(layout.intended.map(portKey));
    for (const ref of layout.open) {
      const key = portKey(ref);
      const selected = selection?.kind === 'port' && portKey(selection.ref) === key;
      const material = selected ? MARKER_SELECTED : split.has(key) ? MARKER_SPLIT : intended.has(key) ? MARKER_INTENDED : MARKER_OPEN;
      const m = new THREE.Mesh(MARKER_GEOMETRY, material);
      m.applyMatrix4(layout.pieces[ref.piece].ports[ref.port]);
      m.userData.port = ref;
      this.markers.add(m);
    }
    // A selected hose's points, to drag (#53).
    const hose = selection?.kind === 'stopper' ? layout.stoppers[selection.index] : undefined;
    if (selection?.kind === 'stopper' && hose?.kind === 'hose') {
      hose.points.forEach(([x, z], point) => {
        const m = new THREE.Mesh(HANDLE_GEOMETRY, point === selection.point ? MARKER_SELECTED : HANDLE);
        m.position.set(x, HOSE_DIAMETER, z);
        m.userData.handle = { kind: 'stopper', index: selection.index, point };
        this.markers.add(m);
      });
    }
    for (const j of layout.joints) {
      const selected = selection?.kind === 'joint' && sameJoint(selection, j);
      const lanes = layout.pieces[j.a.piece].part.ports[j.a.port].lanes.length;
      const m = jointMark(lanes, selected ? MARKER_SELECTED : MARKER_JOINT, selected);
      m.applyMatrix4(layout.pieces[j.a.piece].ports[j.a.port]);
      m.userData.joint = { a: j.a, b: j.b };
      this.markers.add(m);
    }
    // Marks on top of each other: tapping again picks the next (#146).
    // Here they must meet in space: one above another stands apart (#158).
    for (const stack of markStacks(layout, undefined, true)) {
      const sprite = stackSprite(stackLabel(stack, selection));
      // The course is scaled to metres, which would shrink the mark too.
      sprite.scale.set((2 * STACK_MARK_SIZE) / MM, STACK_MARK_SIZE / MM, 1);
      sprite.position.copy(stack.at).setY(stack.at.y + MARKER_PICK_HEIGHT);
      this.markers.add(sprite);
    }
  }

  setStoppersShown(shown: boolean): void {
    this.stoppersShown = shown;
    this.showStoppers();
  }

  private showStoppers(): void {
    for (const g of this.props) if (g.userData.prop.kind === 'stopper') g.visible = this.stoppersShown;
  }

  setClashes(clashes: readonly Clash[]): void {
    for (const sprite of this.clashMarks.children as THREE.Sprite[]) sprite.material.dispose();
    this.clashMarks.clear();
    for (const c of clashes) {
      const sprite = new THREE.Sprite(CLASH_MATERIALS[c.kind]());
      // The course is scaled to metres, which would shrink the mark too.
      sprite.scale.setScalar(CLASH_MARK_SIZE / MM);
      sprite.renderOrder = 10;
      sprite.position.set(c.at.x, c.at.y + GLOBAL_SPEC.fenceHeight, c.at.z);
      this.clashMarks.add(sprite);
    }
  }

  setRunMarks(marks: RunMarks | null): void {
    const next = marks?.pieces.length ? marks : null;
    if (next === this.runMarks) return;
    this.runMarks = next;
    if (!this.updating && this.layout) this.setData(this.layout, this.selection);
  }

  /** Blink the pieces a raise would move, and show the count at the end of a short run. */
  private markRun(): void {
    const run = this.runMarks;
    this.runMaterials.clear();
    if (run) {
      for (const i of run.pieces) {
        this.pieces[i]?.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          o.material = highlighted(o.material, RUN_LEVEL);
          this.runMaterials.add(o.material as THREE.MeshStandardMaterial);
        });
      }
    }
    if (this.shortMark) {
      this.scene.remove(this.shortMark);
      (this.shortMark.material as THREE.SpriteMaterial).map?.dispose();
      this.shortMark.material.dispose();
      this.shortMark = null;
    }
    if (run?.missing && run.end && this.layout) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.scale(2, 2);
      drawShortMark(ctx, 16, 17, run.missing);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, sizeAttenuation: false }));
      sprite.scale.setScalar(0.07);
      sprite.renderOrder = 10;
      const e = this.layout.pieces[run.end.piece].ports[run.end.port].elements;
      this.root.updateMatrixWorld();
      sprite.position.copy(this.root.localToWorld(new THREE.Vector3(e[12], e[13] + 90, e[14])));
      this.scene.add(sprite);
      this.shortMark = sprite;
    }
  }

  /** Point on the page over the course point (mm), or null when it is behind the camera. */
  clientOf(x: number, y: number, z: number): [number, number] | null {
    this.root.updateMatrixWorld();
    return this.toClient(this.root.localToWorld(new THREE.Vector3(x, y, z)));
  }

  /** Point on the page over a scene point, or null when it is behind the camera. */
  private toClient(world: THREE.Vector3): [number, number] | null {
    // The orbit controls move the camera before the frame that updates its matrices.
    this.camera.updateMatrixWorld();
    const p = world.clone().project(this.camera);
    if (p.z > 1) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  }

  /** Floor point (course mm, X/Z) the camera looks at. */
  get centre(): [number, number] {
    return [this.controls.target.x / MM, this.controls.target.z / MM];
  }

  /** Floor point (course mm, X/Z) under a point on the page, or null when it is off the view or above the horizon. */
  floorAt(clientX: number, clientY: number): [number, number] | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    if (clientX < r.left || clientY < r.top || clientX > r.right || clientY > r.bottom) return null;
    const at = this.raycaster({ clientX, clientY }).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (!at) return null;
    const p = this.root.worldToLocal(at);
    return [p.x, p.z];
  }

  /** Aim the camera at the whole course. */
  fit(): void {
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.root);
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 0, 0.5));
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    this.controls.target.copy(centre);
    this.camera.position.copy(centre).add(new THREE.Vector3(0.35, 0.7, -0.6).multiplyScalar(size));
    this.camera.near = size / 1000;
    this.camera.far = size * 20;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!this.active || w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.handlers.onViewChange?.();
  }

  /** The course as it is in view now, without the editing marks, `width` × `height` pixels (the view's shape) (#75). */
  snapshot(width: number, height: number, background?: string): HTMLCanvasElement {
    const { renderer, camera, scene } = this;
    const ratio = renderer.getPixelRatio();
    const marks = [this.markers, this.outlines, this.clashMarks];
    const backdrop = scene.background;
    if (background) scene.background = new THREE.Color(background);
    marks.forEach((m) => (m.visible = false));
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d')!;
    // Drawn larger and copied off in one go, so the page never shows it; a
    // picture for printing is too big for some devices, so it is drawn a tile at a time (#198).
    for (const t of pictureTiles(width, height, SNAPSHOT_TILE)) {
      camera.setViewOffset(width, height, t.x, t.y, t.w, t.h);
      renderer.setPixelRatio(t.w / (this.container.clientWidth || 1));
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, t.x, t.y, t.w, t.h);
    }
    camera.clearViewOffset();
    marks.forEach((m) => (m.visible = true));
    scene.background = backdrop;
    renderer.setPixelRatio(ratio);
    renderer.render(scene, camera);
    return out;
  }

  private render(frame?: XRFrame): void {
    try {
      this.ticker?.();
      if (this.renderer.xr.isPresenting) this.ar.onFrame(frame);
      else this.controls.update();
      const glow = blink(performance.now());
      for (const m of this.runMaterials) m.emissiveIntensity = 0.3 + 1.2 * glow;
      this.renderer.render(this.scene, this.camera);
    } catch (e) {
      this.ar.status.textContent = `描画エラー: ${(e as Error).message}`;
      throw e;
    }
  }

  private get pickState(): PickState {
    return {
      canvas: this.renderer.domElement, camera: this.camera, root: this.root,
      markers: this.markers, pieces: this.pieces, props: this.props,
      toClient: (world) => this.toClient(world),
    };
  }

  private raycaster(e: { clientX: number; clientY: number }): THREE.Raycaster {
    return raycaster(this.pickState, e);
  }

  private hitAt(e: { clientX: number; clientY: number }) {
    return hitAt(this.pickState, e);
  }

  private pick(e: PointerEvent): void {
    const mark = cyclePick(marksNear(this.pickState, e.clientX, e.clientY), this.selection);
    this.handlers.onPick(mark ?? this.hitAt(e)?.target ?? null);
  }
}

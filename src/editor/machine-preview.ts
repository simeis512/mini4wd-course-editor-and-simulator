import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { REGULATION } from '../machine/parts';
import { rideHeight, type MachineSpec } from '../physics/machine-spec';
import { buildMachineMesh, partOf, type MachinePart } from '../physics/machine-mesh';

// The machine screen's 3D look at the machine (#31): the machine as the
// physics builds it, on a road with the regulation's width and length
// marked round it, turned with the mouse or fingers. Drawn only when
// something changes.

const VIEW = { fov: 35, from: new THREE.Vector3(-170, 140, 200) };
/** How solid the chassis box looks here (cosmetic). */
const CHASSIS_OPACITY = 0.35;
/** How the parts being set up glow (#174, cosmetic): the opened one, and all of the tab's while none is open. */
const GLOW = { item: { edges: 1, emissive: 0x145a70 }, tab: { edges: 0.6, emissive: 0x000000 } } as const;
/** The outline of lit parts: the page's accent colour (cosmetic). */
const ACCENT = 0x3fd0ff;
/** Edges sharper than this, degrees, are outlined (cosmetic): a cylinder's rims, not its sides. */
const EDGE_ANGLE = 30;
/** A press that moves less than this, px, is a click that picks a part, not a turn of the view. */
const CLICK_SLOP = 5;

/** How a part is lit: see `lightOf` in machine-pick.ts. */
export type Light = (part: MachinePart) => 'item' | 'tab' | null;

export class MachinePreview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(VIEW.fov, 1, 1, 5000);
  private controls: OrbitControls;
  private machine: THREE.Group | null = null;
  private resize = new ResizeObserver(() => this.fitSize());

  private raycaster = new THREE.Raycaster();
  private down: { x: number; y: number } | null = null;

  /** `onPick` hears of a part clicked in the view. */
  constructor(
    private host: HTMLElement,
    onPick: (part: MachinePart) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(devicePixelRatio);
    host.append(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-1, 2, 1.5);
    this.scene.add(sun);
    this.scene.add(this.road());
    this.camera.position.copy(VIEW.from);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 10, 0);
    this.controls.minDistance = 80;
    this.controls.maxDistance = 1200;
    this.controls.addEventListener('change', () => this.draw());
    this.controls.update();
    this.resize.observe(host);
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }));
    canvas.addEventListener('pointerup', (e) => {
      const down = this.down;
      this.down = null;
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) return;
      const part = this.partAt(e.clientX, e.clientY);
      if (part) onPick(part);
    });
  }

  /** The part under a point of the page; the see-through chassis box only where nothing else is. */
  private partAt(x: number, y: number): MachinePart | null {
    if (!this.machine) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const at = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(at, this.camera);
    const parts = this.raycaster
      .intersectObjects(this.machine.children, false)
      .map((h) => partOf(h.object))
      .filter((p): p is MachinePart => p !== null);
    return parts.find((p) => p.kind !== 'chassis') ?? parts[0] ?? null;
  }

  /** A road under the machine, with the regulation's outline on it. */
  private road(): THREE.Group {
    const g = new THREE.Group();
    const road = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a3e47, roughness: 0.9 }));
    g.add(road);
    const grid = new THREE.GridHelper(400, 40, 0x555b66, 0x474c56);
    grid.position.y = 0.05;
    g.add(grid);
    const w = REGULATION.width / 2;
    const l = REGULATION.length / 2;
    const outline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(w, 0.1, l), new THREE.Vector3(-w, 0.1, l), new THREE.Vector3(-w, 0.1, -l), new THREE.Vector3(w, 0.1, -l)]),
      new THREE.LineBasicMaterial({ color: 0x3fd0ff }),
    );
    g.add(outline);
    return g;
  }

  /** Draw the machine, its parts lit by `light`. */
  show(spec: MachineSpec, light: Light = () => null): void {
    if (this.machine) {
      this.scene.remove(this.machine);
      this.machine.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    }
    this.machine = buildMachineMesh(spec);
    // See through the chassis box to the dampers, brakes and weights under it.
    const box = this.machine.children[0] as THREE.Mesh;
    Object.assign(box.material as THREE.MeshStandardMaterial, { transparent: true, opacity: CHASSIS_OPACITY, depthWrite: false });
    for (const c of this.machine.children) {
      const part = partOf(c);
      const glow = part && light(part);
      if (!glow || !(c instanceof THREE.Mesh)) continue;
      (c.material as THREE.MeshStandardMaterial).emissive.setHex(GLOW[glow].emissive);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(c.geometry, EDGE_ANGLE),
        new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: GLOW[glow].edges, depthTest: false }),
      );
      edges.renderOrder = 2;
      c.add(edges);
    }
    // Its origin is the chassis box's middle: set it on the road.
    this.machine.position.y = rideHeight(spec) * 1000;
    this.scene.add(this.machine);
    this.draw();
  }

  private fitSize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  draw(): void {
    this.renderer.render(this.scene, this.camera);
  }
}

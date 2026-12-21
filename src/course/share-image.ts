import type { Layout } from './course';
import type { LapCheck } from './laps';
import { roadOutline, trackEdge, worldTracks } from './mesh';
import { stopperBounds } from './stoppers';

// The picture of a course for sharing on social media (#75) or printing
// (#198): how it is laid out, and the facts written beside the course.

/** The picture's size: for social media (#75) or for printing on paper (#198). */
export type ShareSize = 'landscape' | 'portrait' | 'a4-landscape' | 'a4-portrait' | 'a3-landscape' | 'a3-portrait';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShareSizeInfo {
  id: ShareSize;
  label: string;
  /** Pixels. */
  width: number;
  height: number;
  /** The paper it is printed on, mm across × down; none for social media. */
  paper?: { w: number; h: number };
}

export interface ShareLayout {
  width: number;
  height: number;
  /** Where the course view goes. */
  course: Rect;
  /** The band for the facts and the QR code. */
  info: Rect;
  /** Pixels to one pixel of the 1920 × 1080 picture, for the size of the writing. */
  unit: number;
}

/** Dots per inch of the pictures for printing. provisional: the usual for print (#198). */
export const PRINT_DPI = 300;
/** Blank paper round a printed picture, mm. provisional: most printers cannot print the edge (#198). */
export const PRINT_MARGIN_MM = 10;

const pixelsOf = (mm: number) => Math.round((mm / 25.4) * PRINT_DPI);
const paper = (id: ShareSize, label: string, w: number, h: number): ShareSizeInfo => ({ id, label, width: pixelsOf(w), height: pixelsOf(h), paper: { w, h } });

/** Sizes offered: 16:9 or 9:16 for social media (#75 決定事項), A4 and A3 for printing (#198). */
export const SHARE_SIZES: readonly ShareSizeInfo[] = [
  { id: 'landscape', label: '横 16:9', width: 1920, height: 1080 },
  { id: 'portrait', label: '縦 9:16', width: 1080, height: 1920 },
  paper('a4-landscape', 'A4 横', 297, 210),
  paper('a4-portrait', 'A4 縦', 210, 297),
  paper('a3-landscape', 'A3 横', 420, 297),
  paper('a3-portrait', 'A3 縦', 297, 420),
];

export const shareSize = (id: ShareSize): ShareSizeInfo => SHARE_SIZES.find((s) => s.id === id)!;

/** Share of the long side given to the facts band. provisional: leaves the course most of the picture. */
const INFO_SHARE = 0.3;
/** The long side the writing is sized for, px. */
const BASE_LONG_SIDE = 1920;

/**
 * The course on the left and the facts on the right (landscape), or the
 * course above them (portrait); on paper, inside a blank margin. `scale`
 * shrinks the whole picture, as for the preview.
 */
export function shareLayout(id: ShareSize, scale = 1): ShareLayout {
  const size = shareSize(id);
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const m = size.paper ? Math.round(pixelsOf(PRINT_MARGIN_MM) * scale) : 0;
  const [x, y, w, h] = [m, m, width - 2 * m, height - 2 * m];
  const unit = Math.max(w, h) / BASE_LONG_SIDE;
  if (w >= h) {
    const info = Math.round(w * INFO_SHARE);
    return { width, height, unit, course: { x, y, w: w - info, h }, info: { x: x + w - info, y, w: info, h } };
  }
  const info = Math.round(h * INFO_SHARE);
  return { width, height, unit, course: { x, y, w, h: h - info }, info: { x, y: y + h - info, w, h: info } };
}

/**
 * Cuts a `width` × `height` picture into equal tiles no larger than `max`
 * on a side, each the picture's own shape, for drawing a big 3D picture a
 * piece at a time (#198).
 */
export function pictureTiles(width: number, height: number, max: number): Rect[] {
  const n = Math.max(1, Math.ceil(Math.max(width, height) / max));
  const at = (i: number, size: number) => Math.round((i * size) / n);
  const tiles: Rect[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const [x, y] = [at(i, width), at(j, height)];
      tiles.push({ x, y, w: at(i + 1, width) - x, h: at(j + 1, height) - y });
    }
  }
  return tiles;
}

/** The largest rectangle of `aspect` (width / height) centred in a `w` × `h` area, `margin` in from its edges. */
export function frameIn(w: number, h: number, aspect: number, margin = 0): Rect {
  const aw = Math.max(1, w - 2 * margin);
  const ah = Math.max(1, h - 2 * margin);
  const fw = Math.min(aw, ah * aspect);
  const fh = fw / aspect;
  return { x: (w - fw) / 2, y: (h - fh) / 2, w: fw, h: fh };
}

/** How far the course reaches across the floor, mm: [x0, x1, z0, z1], fences included; null when it has no road. */
function courseBounds(layout: Layout): [number, number, number, number] | null {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { samples, section } of worldTracks(layout)) {
    const edges = [roadOutline(samples, section), ...section.fences.map((f) => trackEdge(samples, f))];
    for (const p of edges.flat()) {
      [x0, x1, z0, z1] = [Math.min(x0, p.x), Math.max(x1, p.x), Math.min(z0, p.z), Math.max(z1, p.z)];
    }
  }
  return x0 > x1 ? null : [x0, x1, z0, z1];
}

const extentOf = (b: [number, number, number, number] | null) => (b ? { x: b[1] - b[0], z: b[3] - b[2] } : { x: 0, z: 0 });

/** How far the course reaches across the floor, mm: X (left to right) and Z (front to back), fences included. */
export function courseExtent(layout: Layout): { x: number; z: number } {
  return extentOf(courseBounds(layout));
}

/** The floor the course takes with the hoses and boxes round it (#53): what the room must have, mm. */
export function floorExtent(layout: Layout): { x: number; z: number } {
  const [a, b] = [courseBounds(layout), stopperBounds(layout.stoppers)];
  if (!a || !b) return extentOf(a ?? b);
  return extentOf([Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3])]);
}

const metres = (mm: number) => `${(mm / 1000).toFixed(1)} m`;

/** One line of facts: a label and its value. */
export interface ShareFact {
  label: string;
  value: string;
}

/**
 * The facts written beside the course: the length of a full run (every
 * lane's lap added up, as the official "about 20 m" of the basic set), the
 * size on the floor (longer side first) and the number of pieces.
 */
export function shareFacts(laps: LapCheck | null, extent: { x: number; z: number }, pieces: number): ShareFact[] {
  const facts: ShareFact[] = [];
  if (laps && laps.laps.every((l) => l.next !== null)) {
    const total = laps.laps.reduce((sum, l) => sum + l.length, 0);
    facts.push({ label: laps.allLanes ? `全長（${laps.cycle.length}周）` : '全長（各レーン1周の合計）', value: metres(total) });
  }
  const [long, short] = extent.x >= extent.z ? [extent.x, extent.z] : [extent.z, extent.x];
  if (long > 0) facts.push({ label: '大きさ', value: `${metres(long)} × ${metres(short)}` });
  facts.push({ label: 'ピース', value: `${pieces} 個` });
  return facts;
}

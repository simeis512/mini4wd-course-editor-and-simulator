/** A box on the panel picture, px. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Lay out boxes of the given widths left to right, wrapping to a new row
 * when the next would pass `width` (#148: the in-world AR panel). Rows are
 * `rowHeight` tall with `gap` between boxes and rows, starting at `top`.
 * A box wider than the panel gets a row of its own, cut to the panel.
 */
export function flowRows(widths: readonly number[], width: number, rowHeight: number, gap: number, top = 0): Box[] {
  const boxes: Box[] = [];
  let x = 0;
  let y = top;
  for (const w0 of widths) {
    const w = Math.min(w0, width);
    if (x > 0 && x + w > width) {
      x = 0;
      y += rowHeight + gap;
    }
    boxes.push({ x, y, w, h: rowHeight });
    x += w + gap;
  }
  return boxes;
}

/** Index of the first box holding the point, or -1. */
export function boxAt(boxes: readonly Box[], x: number, y: number): number {
  return boxes.findIndex((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
}

/**
 * Whether the panel, standing at heading `panelYaw` from the viewer, has
 * fallen so far to the side of where the viewer looks (`viewYaw`) that it
 * should come round in front again (radians, about the up axis).
 */
export function panelBehind(panelYaw: number, viewYaw: number, limit: number): boolean {
  let d = (viewYaw - panelYaw) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return Math.abs(d) > limit;
}

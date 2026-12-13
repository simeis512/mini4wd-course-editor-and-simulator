import { describe, expect, it } from 'vitest';
import { boxAt, flowRows, panelBehind } from './ar-panel-layout';

describe('flowRows', () => {
  it('wraps when the next box would pass the width', () => {
    const boxes = flowRows([40, 40, 40], 100, 20, 10);
    expect(boxes).toEqual([
      { x: 0, y: 0, w: 40, h: 20 },
      { x: 50, y: 0, w: 40, h: 20 },
      { x: 0, y: 30, w: 40, h: 20 },
    ]);
  });
  it('starts at the top given and cuts a box wider than the panel', () => {
    expect(flowRows([150], 100, 20, 10, 5)).toEqual([{ x: 0, y: 5, w: 100, h: 20 }]);
  });
});

describe('boxAt', () => {
  it('finds the box under a point', () => {
    const boxes = flowRows([40, 40], 100, 20, 10);
    expect(boxAt(boxes, 60, 10)).toBe(1);
    expect(boxAt(boxes, 45, 10)).toBe(-1);
  });
});

describe('panelBehind', () => {
  it('is true only past the limit, either way round', () => {
    expect(panelBehind(0, 0.5, 0.7)).toBe(false);
    expect(panelBehind(0, -0.8, 0.7)).toBe(true);
    expect(panelBehind(3.1, -3.1, 0.7)).toBe(false);
  });
});

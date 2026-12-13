import { describe, expect, it } from 'vitest';
import { standardSetup, type MachineSetup } from '../machine/setup';
import { clampPick, itemCount, lightOf, pickOfPart } from './machine-pick';

const setup: MachineSetup = {
  ...standardSetup(),
  rollers: [
    { z: 70, y: 12, width: 105, diameter: 13, kind: 'alu-bearing' },
    { side: 'left', z: -70, y: 12, width: 105, diameter: 13, kind: 'alu-bearing' },
    { z: -70, y: 24, width: 105, diameter: 13, kind: 'alu-bearing' },
  ],
  dampers: [{ weight: 'heavy', x: 0, y: 15, z: -50, stroke: 3 }],
};

describe('machine screen picks (#174)', () => {
  it('picks a roller by its pair: both of a pair, one-sided ones on their own', () => {
    // Drawn rollers: pair 0 twice, pair 1 once, pair 2 twice.
    expect([0, 1, 2, 3, 4].map((i) => pickOfPart(setup, { kind: 'roller', index: i }).item)).toEqual([0, 0, 1, 2, 2]);
    expect(pickOfPart(setup, { kind: 'damper', index: 0 })).toEqual({ tab: 'dampers', item: 0 });
    expect(pickOfPart(setup, { kind: 'tyre', index: 3 })).toEqual({ tab: 'tyres', item: null });
    expect(pickOfPart(setup, { kind: 'chassis', index: 0 })).toEqual({ tab: 'basics', item: null });
  });

  it('lights every part of the tab with none open, else the opened item only', () => {
    const all = lightOf(setup, { tab: 'rollers', item: null }, { kind: 'roller', index: 3 });
    expect(all).toBe('tab');
    expect(lightOf(setup, { tab: 'rollers', item: 2 }, { kind: 'roller', index: 3 })).toBe('item');
    expect(lightOf(setup, { tab: 'rollers', item: 2 }, { kind: 'roller', index: 0 })).toBeNull();
    expect(lightOf(setup, { tab: 'rollers', item: null }, { kind: 'damper', index: 0 })).toBeNull();
    expect(lightOf(setup, { tab: 'basics', item: null }, { kind: 'chassis', index: 0 })).toBe('tab');
  });

  it('closes an item that was removed', () => {
    expect(itemCount(setup, 'rollers')).toBe(3);
    expect(itemCount(setup, 'basics')).toBeNull();
    expect(clampPick(setup, { tab: 'dampers', item: 1 })).toEqual({ tab: 'dampers', item: null });
    expect(clampPick(setup, { tab: 'dampers', item: 0 })).toEqual({ tab: 'dampers', item: 0 });
  });
});

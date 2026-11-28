import { describe, expect, it } from 'vitest';
import { layoutCourse } from '../course/course';
import { basicOval } from '../course/presets';
import { STANDARD_MACHINE } from './machine-setup';
import type { MachineSpec } from './machine-spec';
import { Run } from './run';
import { FULL_THRUST, THRUST_GRIP, thrustForce } from './thrust';

const deg = (d: number) => (d * Math.PI) / 180;
const leant = (d: number): MachineSpec => ({ ...STANDARD_MACHINE, rollers: STANDARD_MACHINE.rollers.map((r) => ({ ...r, thrust: deg(d) })) });

/** Run the basic oval for `seconds`, adding up the thrust force each 10 ms. */
async function oval(spec: MachineSpec, seconds = 6) {
  const run = (await Run.create(layoutCourse(basicOval()), 1, 0, spec))!;
  let sum = 0;
  let n = 0;
  let s = run.advance(0);
  while (s.time < seconds && !s.out) {
    s = run.advance(0.01);
    sum += run.thrustForce();
    n++;
  }
  run.free();
  return { state: s, mean: sum / n };
}

describe('roller thrust angles (#178)', () => {
  it('holds down by a share of the fence push that grows with the angle up to its full', () => {
    expect(thrustForce(2, 0)).toBe(0);
    expect(thrustForce(0, FULL_THRUST)).toBe(0);
    expect(thrustForce(2, FULL_THRUST / 2)).toBeCloseTo(THRUST_GRIP);
    expect(thrustForce(2, FULL_THRUST)).toBeCloseTo(2 * THRUST_GRIP);
    expect(thrustForce(2, 3 * FULL_THRUST)).toBeCloseTo(2 * THRUST_GRIP);
    // Leant back, it lifts.
    expect(thrustForce(2, -FULL_THRUST)).toBeCloseTo(-2 * THRUST_GRIP);
  });

  it('upright rollers add nothing', async () => {
    const { mean } = await oval(STANDARD_MACHINE, 1);
    expect(mean).toBe(0);
  }, 30000);

  it('holds the machine down on the fences of the basic oval, and lifts it when leant back', async () => {
    const down = await oval(leant(2));
    expect(down.state.out).toBeNull();
    expect(down.state.laps).toBeGreaterThanOrEqual(2);
    expect(down.mean).toBeGreaterThan(0.05);
    const up = await oval(leant(-2), 3);
    expect(up.mean).toBeLessThan(-0.02);
  }, 60000);
});

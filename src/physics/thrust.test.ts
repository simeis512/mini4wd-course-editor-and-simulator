import { describe, expect, it } from 'vitest';
import { layoutCourse } from '../course/course';
import { basicOval } from '../course/presets';
import { STANDARD_MACHINE } from './machine-setup';
import type { MachineSpec } from './machine-spec';
import { Run } from './run';
import { FULL_SLIP, THRUST_GRIP, thrustForce } from './thrust';

const deg = (d: number) => (d * Math.PI) / 180;
const leant = (d: number): MachineSpec => ({ ...STANDARD_MACHINE, rollers: STANDARD_MACHINE.rollers.map((r) => ({ ...r, thrust: deg(d) })) });

/** Run the basic oval for `seconds`, adding up the thrust force each 10 ms. */
async function oval(spec: MachineSpec, seconds = 6) {
  const run = (await Run.create(layoutCourse(basicOval()), 1, 0, spec))!;
  let sum = 0;
  let drag = 0;
  let n = 0;
  let s = run.advance(0);
  while (s.time < seconds && !s.out) {
    s = run.advance(0.01);
    sum += run.thrustForce();
    drag += run.thrustDrag();
    n++;
  }
  run.free();
  return { state: s, mean: sum / n, drag: drag / n };
}

describe('roller thrust angles (#178)', () => {
  it('grips against the roller sliding along its shaft, up to a share of the fence push', () => {
    expect(thrustForce(0, deg(2), 5, 0)).toBe(0);
    // Upright and holding its height: nothing.
    expect(thrustForce(2, 0, 5, 0)).toBe(0);
    // Upright, climbing or sinking: held where it is (#184: MuJoCo).
    expect(thrustForce(2, 0, 5, 1)).toBeCloseTo(2 * THRUST_GRIP);
    expect(thrustForce(2, 0, 5, -1)).toBeCloseTo(-2 * THRUST_GRIP);
    expect(thrustForce(2, 0, 5, FULL_SLIP / 2)).toBeCloseTo(THRUST_GRIP);
    // Leant top forward and held at its height: pulled down, all the grip at speed.
    expect(thrustForce(2, deg(2), 5, 0)).toBeCloseTo(2 * THRUST_GRIP);
    expect(thrustForce(2, deg(2), 5, -5 * Math.sin(deg(2)))).toBeCloseTo(0);
    // Even leant, sinking fast it is held up.
    expect(thrustForce(2, deg(2), 5, -1)).toBeCloseTo(-2 * THRUST_GRIP);
    // Leant back, it lifts.
    expect(thrustForce(2, deg(-2), 5, 0)).toBeCloseTo(-2 * THRUST_GRIP);
    // Never more than stops the slide.
    expect(thrustForce(2, 0, 5, 1, 0.1)).toBeCloseTo(0.1);
  });

  it('upright rollers on a level oval add next to nothing', async () => {
    const { state, mean } = await oval(STANDARD_MACHINE, 1);
    expect(state.out).toBeNull();
    expect(Math.abs(mean)).toBeLessThan(0.05);
  }, 30000);

  it('holds the machine down on the fences of the basic oval, and lifts it when leant back', async () => {
    const down = await oval(leant(2));
    expect(down.state.out).toBeNull();
    expect(down.state.laps).toBeGreaterThanOrEqual(2);
    expect(down.mean).toBeGreaterThan(0.05);
    // Holding down costs a pull back of the force × sin(angle) (#184).
    expect(down.drag).toBeGreaterThan(0);
    expect(down.drag).toBeLessThan(down.mean * Math.sin(deg(2)) * 1.5);
    const up = await oval(leant(-2), 3);
    expect(up.mean).toBeLessThan(-0.02);
  }, 60000);
});

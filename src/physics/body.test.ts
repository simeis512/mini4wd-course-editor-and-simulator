import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { layoutCourse } from '../course/course';
import { basicOval } from '../course/presets';
import { standardBody, standardSetup } from '../machine/setup';
import { createMachine } from './machine';
import { specFromSetup } from './machine-setup';
import { Run } from './run';
import { createPhysicsWorld } from './world';

// The body (#176): a box over the chassis with its mass at its centre of mass.

const setup = standardSetup();
const body = standardBody(setup.chassis);

async function machine(cg: number) {
  const world = await createPhysicsWorld();
  const m = createMachine(world, specFromSetup({ ...setup, body: { ...body, cg } }), new Vector3(), new Vector3(0, 0, 1));
  const out = { mass: m.body.mass(), com: m.body.localCom().y, colliders: m.colliders.length };
  world.free();
  return out;
}

describe('the body (#176)', () => {
  it('keeps the machine\'s mass, moves its centre of mass with the body\'s, and adds a box that touches', async () => {
    const plain = specFromSetup(setup);
    const low = await machine(body.bottom);
    const high = await machine(body.bottom + body.height);
    expect(low.mass).toBeCloseTo(plain.mass, 6);
    expect(high.com - low.com).toBeCloseTo(((body.height * body.mass) / 115) * 0.001, 4);
    // Chassis box, four rollers, the body.
    expect(low.colliders).toBe(1 + plain.rollers.length + 1);
  });

  it('laps the basic oval with the starting body on', async () => {
    const run = (await Run.create(layoutCourse(basicOval()), 1, 0, specFromSetup({ ...setup, body })))!;
    const s = run.advance(6);
    run.free();
    expect(s.out).toBeNull();
    expect(s.laps).toBeGreaterThanOrEqual(2);
  }, 30000);
});

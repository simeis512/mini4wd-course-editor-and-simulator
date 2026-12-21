import { describe, expect, it } from 'vitest';
import { emptyCourse, layoutCourse } from './course';
import { addStopper, newStopper } from './stoppers';
import { checkLaps } from './laps';
import { basicOval } from './presets';
import { courseExtent, floorExtent, frameIn, luminance, pictureTiles, printColours, shareFacts, shareLayout, SHARE_SIZES } from './share-image';

describe('shareLayout', () => {
  it.each(SHARE_SIZES.map((a) => a.id))('fills the %s picture with the course and the facts band, without overlap', (id) => {
    const { width, height, course, info } = shareLayout(id);
    const margin = course.x;
    expect(course.w * course.h + info.w * info.h).toBe((width - 2 * margin) * (height - 2 * margin));
    expect(course.x + course.w <= info.x || course.y + course.h <= info.y).toBe(true);
    expect(Math.max(info.x + info.w, course.x + course.w)).toBe(width - margin);
    expect(Math.max(info.y + info.h, course.y + course.h)).toBe(height - margin);
  });

  it('puts the facts on the right of a landscape picture and under a portrait one', () => {
    expect(shareLayout('landscape').info.x).toBeGreaterThan(0);
    expect(shareLayout('portrait').info.y).toBeGreaterThan(0);
    expect(shareLayout('a4-landscape').info.x).toBeGreaterThan(shareLayout('a4-landscape').info.y);
    expect(shareLayout('a3-portrait').info.y).toBeGreaterThan(shareLayout('a3-portrait').info.x);
  });

  it('prints at 300 dpi inside a 10 mm margin (#198)', () => {
    const a4 = shareLayout('a4-landscape');
    expect([a4.width, a4.height]).toEqual([3508, 2480]);
    expect(a4.course.x).toBe(118);
    expect([shareLayout('a3-portrait').width, shareLayout('a3-portrait').height]).toEqual([3508, 4961]);
    // Social media pictures go to the edge, with the writing at its own size.
    expect(shareLayout('landscape').course.x).toBe(0);
    expect(shareLayout('landscape').unit).toBe(1);
  });

  it('follows the resolution and margin chosen for printing, within 0–30 mm', () => {
    const a4 = shareLayout('a4-portrait', 1, { dpi: 150, margin: 0, background: '#ffffff' });
    expect([a4.width, a4.height, a4.course.x]).toEqual([1240, 1754, 0]);
    expect(shareLayout('a4-portrait', 1, { dpi: 600, margin: 5, background: '#000000' }).course.x).toBe(118);
    expect(shareLayout('a4-portrait', 1, { dpi: 300, margin: 99, background: '#ffffff' }).course.x).toBe(354);
    // Social media pictures keep their size.
    expect(shareLayout('landscape', 1, { dpi: 600, margin: 20, background: '#ffffff' }).width).toBe(1920);
  });

  it('shrinks the whole picture for the preview', () => {
    const full = shareLayout('a3-landscape');
    const small = shareLayout('a3-landscape', 0.25);
    expect(small.width).toBe(Math.round(full.width / 4));
    expect(small.unit).toBeCloseTo(full.unit / 4, 2);
  });
});

describe('pictureTiles', () => {
  it('is the whole picture when it is small enough', () => {
    expect(pictureTiles(1920, 1080, 2048)).toEqual([{ x: 0, y: 0, w: 1920, h: 1080 }]);
  });

  it('cuts a big picture into tiles of its own shape that cover it once', () => {
    const tiles = pictureTiles(4725, 3272, 2048);
    expect(tiles).toHaveLength(9);
    expect(tiles.reduce((sum, t) => sum + t.w * t.h, 0)).toBe(4725 * 3272);
    for (const t of tiles) {
      expect(Math.max(t.w, t.h)).toBeLessThanOrEqual(2048);
      expect(t.w / t.h).toBeCloseTo(4725 / 3272, 2);
    }
  });
});

describe('frameIn', () => {
  it('is as large as fits, centred', () => {
    expect(frameIn(1000, 500, 1, 0)).toEqual({ x: 250, y: 0, w: 500, h: 500 });
    expect(frameIn(1000, 500, 4, 50)).toEqual({ x: 50, y: 137.5, w: 900, h: 225 });
  });
});

describe('courseExtent and shareFacts', () => {
  const layout = layoutCourse(basicOval());

  it('measures the basic oval, fences included: a U-turn across, two straights and two U-turns along', () => {
    const { x, z } = courseExtent(layout);
    expect(Math.min(x, z)).toBeCloseTo(1445, 0);
    expect(Math.max(x, z)).toBeCloseTo(3065, 0);
  });

  it('takes in the hoses and boxes round the course for the floor it needs (#53)', () => {
    expect(floorExtent(layout)).toEqual(courseExtent(layout));
    const { x, z } = courseExtent(layout);
    // A box well off to the side, as wide as the course is long either way.
    const boxed = layoutCourse(addStopper(basicOval(), { kind: 'box', size: 0, x: 3000, z: 0, yaw: 0 }));
    expect(floorExtent(boxed).x).toBeGreaterThan(x);
    expect(floorExtent(boxed).z).toBeCloseTo(z);
    const loop = floorExtent(layoutCourse(addStopper(emptyCourse(), newStopper('hose', 0, 0))));
    expect(loop.x).toBeCloseTo(400 + 15, 0);
  });

  it('gives the full run of the basic oval as about 20 m', () => {
    const facts = shareFacts(checkLaps(layout), courseExtent(layout), layout.pieces.length);
    expect(facts[0]).toEqual({ label: '全長（3周）', value: '20.0 m' });
    expect(facts.map((f) => f.label)).toEqual(['全長（3周）', '大きさ', 'ピース']);
    expect(facts[2].value).toBe(`${layout.pieces.length} 個`);
  });

  it('leaves out the length when a lane is broken, and the size of an empty course', () => {
    expect(shareFacts(null, { x: 0, z: 0 }, 0)).toEqual([{ label: 'ピース', value: '0 個' }]);
  });
});

describe('printColours', () => {
  it('writes dark on a white page and light on a black one, the course a shade off the page', () => {
    const white = printColours('#ffffff');
    expect(white.page).toBe('#ffffff');
    expect(luminance(white.text)).toBeLessThan(0.05);
    expect(white.course).not.toBe(white.page);
    expect(luminance(white.course)).toBeGreaterThan(0.85);
    const black = printColours('#000000');
    expect(luminance(black.text)).toBeGreaterThan(0.7);
    expect(luminance(black.muted)).toBeGreaterThan(luminance(black.page));
  });

  it('picks the writing by how light a chosen colour is', () => {
    expect(luminance(printColours('#ffe08a').text)).toBeLessThan(0.05);
    expect(luminance(printColours('#1d3b6e').text)).toBeGreaterThan(0.7);
  });
});

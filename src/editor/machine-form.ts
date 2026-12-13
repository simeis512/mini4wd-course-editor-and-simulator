import {
  BATTERIES,
  BRAKE_SPONGES,
  byId,
  CHASSIS,
  DAMPER_WEIGHTS,
  GEARS,
  REGULATION,
  ROLLER_KINDS,
  ROLLER_SIZES,
  TYRE_KINDS,
  TYRES,
} from '../machine/parts';
import { GUIDE_BODY_MASS, kitRollers, massOf, MAX_THRUST, standardBody, motorsFor, ROLLER_PRESETS, withChassis, type MachineSetup } from '../machine/setup';
import { itemCount, MACHINE_TABS, type MachinePick, type MachineTab } from './machine-pick';

// The machine screen's settings (#31): the parts picked and where they go,
// drawn afresh from the setup after every change.

type Change = (next: MachineSetup) => void;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

function select(value: string, options: readonly { value: string; label: string }[], set: (v: string) => void, title = ''): HTMLSelectElement {
  const s = el('select', { title });
  for (const o of options) s.append(el('option', { value: o.value, textContent: o.label }));
  s.value = value;
  s.addEventListener('change', () => set(s.value));
  return s;
}

/** A number box in mm (or g), stepping by `step`; empty only where `optional`. */
function number(value: number | undefined, step: number, set: (v: number | undefined) => void, opts: { min?: number; optional?: boolean; placeholder?: string } = {}): HTMLInputElement {
  const i = el('input', { type: 'number', step: String(step), value: value === undefined ? '' : String(value), placeholder: opts.placeholder ?? '' });
  if (opts.min !== undefined) i.min = String(opts.min);
  i.addEventListener('change', () => {
    if (i.value === '' && opts.optional) return set(undefined);
    const v = Number(i.value);
    if (i.value === '' || !Number.isFinite(v) || (opts.min !== undefined && v < opts.min)) {
      i.value = value === undefined ? '' : String(value);
      return;
    }
    set(v);
  });
  return i;
}

const field = (label: string, input: HTMLElement, unit = '', title = '') => el('label', { className: 'mfield', title }, el('span', {}, label), input, unit);

function section(title: string, ...kids: Node[]): HTMLElement {
  return el('section', { className: 'msection' }, el('h3', {}, title), ...kids);
}

/** Which item of a list is open, and how to open another (#174). */
interface Opened {
  item: number | null;
  open(item: number | null): void;
}

/**
 * A list of items, each a line saying what it is that opens to its
 * settings (one at a time, #174), with a remove button each and an add
 * button below that opens what it adds.
 */
function list<T>(
  items: readonly T[],
  sum: (item: T) => string,
  row: (item: T, set: (next: T) => void) => HTMLElement[],
  update: (items: T[], open?: number) => void,
  add: () => T,
  addLabel: string,
  opened: Opened,
): HTMLElement[] {
  const rows = items.map((item, i) => {
    const open = opened.item === i;
    const set = (next: T) => update(items.map((x, j) => (j === i ? next : x)));
    const head = el('button', { className: 'mitem-sum', type: 'button' }, el('span', { className: 'mitem-no' }, `${i + 1}`), el('span', {}, sum(item)));
    head.setAttribute('aria-expanded', String(open));
    head.addEventListener('click', () => opened.open(open ? null : i));
    const remove = el('button', { className: 'small', textContent: '×', title: '外す' });
    remove.setAttribute('aria-label', `${i + 1} を外す`);
    remove.addEventListener('click', () => update(items.filter((_, j) => j !== i)));
    const card = el('div', { className: open ? 'mitem open' : 'mitem' }, el('div', { className: 'mitem-head' }, head, remove));
    if (open) card.append(el('div', { className: 'mgrid' }, ...row(item, set)));
    return card;
  });
  const addButton = el('button', { textContent: addLabel });
  addButton.addEventListener('click', () => update([...items, add()], items.length));
  return [...rows, addButton];
}

const mm = (v: number) => `${Number(v.toFixed(1))}mm`;
/** Forward or back of the chassis middle, in words. */
const along = (z: number) => (z >= 0 ? `前 ${mm(z)}` : `後ろ ${mm(-z)}`);

const opts = <T,>(items: readonly T[], value: (t: T) => string, label: (t: T) => string) => items.map((t) => ({ value: value(t), label: label(t) }));

/**
 * Draw the settings of the tab picked (#174: one group of parts at a time,
 * tabs along the top), with its list's opened item open.
 */
export function renderMachineForm(root: HTMLElement, setup: MachineSetup, change: Change, pick: MachinePick, setPick: (pick: MachinePick) => void): void {
  const set = (patch: Partial<MachineSetup>) => change({ ...setup, ...patch });
  const opened: Opened = { item: pick.item, open: (item) => setPick({ ...pick, item }) };
  /** Change a list, opening the item `open` (an added one) or keeping the one open. */
  const setList = (patch: Partial<MachineSetup>, open?: number) => {
    set(patch);
    // After the change, so that the item added is there to open.
    if (open !== undefined) setPick({ ...pick, item: open });
  };
  const chassis = byId(CHASSIS, setup.chassis);
  const mass = massOf(setup);

  const basics = section(
    '基本',
    field('シャーシ', select(setup.chassis, opts(CHASSIS, (c) => c.id, (c) => c.name), (v) => change(withChassis(setup, v)))),
    field('モーター', select(setup.motor, opts(motorsFor(setup.chassis), (m) => m.id, (m) => m.name), (v) => set({ motor: v }), chassis.shaft === 'dual' ? '両軸モーター' : '片軸モーター')),
    field('ギヤ比', select(String(setup.gearRatio), opts(GEARS, (g) => String(g.ratio), (g) => g.name), (v) => set({ gearRatio: Number(v) }))),
    field('電池', select(setup.battery, opts(BATTERIES, (b) => b.id, (b) => b.name), (v) => set({ battery: v }))),
  );

  // Front and rear alike unless asked otherwise (owner 2026-11-19).
  const split = setup.rearTyre !== undefined || setup.rearTyreKind !== undefined;
  const splitBox = el('input', { type: 'checkbox' });
  splitBox.checked = split;
  splitBox.addEventListener('change', () =>
    change(splitBox.checked ? { ...setup, rearTyre: setup.tyre, rearTyreKind: setup.tyreKind } : { ...setup, rearTyre: undefined, rearTyreKind: undefined }),
  );
  const tyreFields = (end: string, tyre: string, kind: string, setTyre: (v: string) => void, setKind: (v: string) => void) => [
    field(`${end}タイヤ`, select(tyre, opts(TYRES, (t) => t.id, (t) => t.name), setTyre)),
    field(`${end}種類`, select(kind, opts(TYRE_KINDS, (t) => t.id, (t) => t.name), setKind)),
  ];
  const tyres = section(
    'タイヤ',
    ...tyreFields(split ? '前の' : '', setup.tyre, setup.tyreKind, (v) => set({ tyre: v }), (v) => set({ tyreKind: v })),
    ...(split
      ? tyreFields('後ろの', setup.rearTyre ?? setup.tyre, setup.rearTyreKind ?? setup.tyreKind, (v) => set({ rearTyre: v }), (v) => set({ rearTyreKind: v }))
      : []),
    el('label', { className: 'mcheck' }, splitBox, '前後で変える'),
  );

  const weight = section(
    '重さ',
    el('p', { className: 'hint' }, `パーツからの目安 ${mass.estimated.toFixed(1)} g（シャーシ・電池 ${mass.base.toFixed(1)}、${setup.body ? `ボディ ${mass.body.toFixed(1)}、` : ''}ローラー ${mass.rollers.toFixed(1)}、マスダンパー ${mass.dampers.toFixed(1)}、おもり ${mass.weights.toFixed(1)}）`),
    field(
      '実測',
      number(setup.measuredMass, 0.1, (v) => set({ measuredMass: v }), { min: 0.1, optional: true, placeholder: '空なら目安' }),
      'g',
      '量りで量った重さ（電池込み）。入れると目安の代わりに使います',
    ),
  );

  const presets = select(
    '',
    [{ value: '', label: 'ひな形から選ぶ…' }, ...ROLLER_PRESETS.map((p, i) => ({ value: String(i), label: p.name }))],
    (v) => {
      if (v === '') return;
      set({ rollers: ROLLER_PRESETS[Number(v)].rollers(chassis.length) });
      setPick({ ...pick, item: null });
    },
  );
  const rollers = section(
    'ローラー',
    el('p', { className: 'hint' }, `ふつうは左右 1 組で、「左だけ」「右だけ」にすると片側に 1 個だけ置けます。前後はシャーシの真ん中から前が +。高さはローラーの真ん中の路面からの高さ。幅は左右のローラーの外側どうし（片側だけなら、真ん中から外側までの 2 倍。規定 ${REGULATION.width}mm まで）。`),
    presets,
    ...list(
      setup.rollers,
      (r) =>
        [
          r.side === 'left' ? '左だけ' : r.side === 'right' ? '右だけ' : '',
          along(r.z),
          `高さ ${mm(r.y)}`,
          `${r.diameter}mm`,
          byId(ROLLER_KINDS, r.kind).name,
          r.thrust ? `スラスト ${r.thrust}°` : '',
        ]
          .filter(Boolean)
          .join('・'),
      (r, setR) => [
        field(
          '左右',
          select(r.side ?? 'both', [{ value: 'both', label: '左右とも' }, { value: 'left', label: '左だけ' }, { value: 'right', label: '右だけ' }], (v) => {
            const { side: _, ...rest } = r;
            setR(v === 'both' ? rest : { ...rest, side: v as 'left' | 'right' });
          }),
        ),
        field('径', select(String(r.diameter), opts([...ROLLER_SIZES].sort((a, b) => a - b), String, (d) => `${d}mm`), (v) => setR({ ...r, diameter: Number(v) }))),
        field('種類', select(r.kind, opts(ROLLER_KINDS, (k) => k.id, (k) => k.name), (v) => setR({ ...r, kind: v }))),
        field('前後', number(r.z, 0.5, (v) => setR({ ...r, z: v! })), 'mm'),
        field('高さ', number(r.y, 1.5, (v) => setR({ ...r, y: v! }), { min: 0 }), 'mm', 'スペーサー 1.5mm 刻みで上下します（数値は自由に入れられます）'),
        field('幅', number(r.width, 0.5, (v) => setR({ ...r, width: v! }), { min: 0 }), 'mm'),
        field(
          'スラスト',
          number(r.thrust ?? 0, 0.5, (v) => {
            const { thrust: _, ...rest } = r;
            setR(v ? { ...rest, thrust: Math.max(-MAX_THRUST, Math.min(MAX_THRUST, v)) } : rest);
          }),
          '°',
          `ローラーの軸の上を前へ倒す角度。+ でフェンスに押し付けられたときマシンを下へ押さえ、- で浮かせます（±${MAX_THRUST}° まで。効き方は仮の値です）`,
        ),
      ],
      (items, open) => setList({ rollers: items }, open),
      () => kitRollers(chassis.length)[0],
      '＋ ローラーを足す',
      opened,
    ),
  );

  const dampers = section(
    'マスダンパー',
    el('p', { className: 'hint' }, '高さは下がりきったときのウエイトの真ん中。動く幅を 0 にすると動かない重りになります。左右は左が +。'),
    ...list(
      setup.dampers,
      (d) => [byId(DAMPER_WEIGHTS, d.weight).name, along(d.z), `高さ ${mm(d.y)}`, d.stroke > 0 ? `動く幅 ${mm(d.stroke)}` : '固定'].join('・'),
      (d, setD) => [
        field('ウエイト', select(d.weight, opts(DAMPER_WEIGHTS, (w) => w.id, (w) => `${w.name}（${w.mass}g）`), (v) => setD({ ...d, weight: v }))),
        field('動く幅', number(d.stroke, 0.5, (v) => setD({ ...d, stroke: v! }), { min: 0 }), 'mm'),
        field('前後', number(d.z, 1, (v) => setD({ ...d, z: v! })), 'mm'),
        field('左右', number(d.x, 1, (v) => setD({ ...d, x: v! })), 'mm'),
        field('高さ', number(d.y, 0.5, (v) => setD({ ...d, y: v! }), { min: 0 }), 'mm'),
      ],
      (items, open) => setList({ dampers: items }, open),
      () => ({ weight: 'heavy', x: 0, y: 15, z: -chassis.length / 2 + 15, stroke: 3 }),
      '＋ マスダンパーを足す',
      opened,
    ),
  );

  const brakes = section(
    'ブレーキ',
    el('p', { className: 'hint' }, `スポンジの下面の路面からの高さ（平らなところで）。規定の最低地上高は ${REGULATION.clearance}mm。`),
    ...list(
      setup.brakes,
      (b) => [byId(BRAKE_SPONGES, b.sponge).name, along(b.z), `地上高 ${mm(b.gap)}`].join('・'),
      (b, setB) => [
        field('スポンジ', select(b.sponge, opts(BRAKE_SPONGES, (s) => s.id, (s) => s.name), (v) => setB({ ...b, sponge: v }))),
        field('地上高', number(b.gap, 0.5, (v) => setB({ ...b, gap: v! })), 'mm'),
        field('前後', number(b.z, 1, (v) => setB({ ...b, z: v! })), 'mm'),
        field('幅', number(b.width, 1, (v) => setB({ ...b, width: v! }), { min: 1 }), 'mm'),
        field('長さ', number(b.length, 1, (v) => setB({ ...b, length: v! }), { min: 1 }), 'mm'),
      ],
      (items, open) => setList({ brakes: items }, open),
      () => ({ sponge: 'white', z: -chassis.length / 2 - 2, width: 40, length: 10, gap: 2 }),
      '＋ ブレーキを足す',
      opened,
    ),
  );

  const weights = section(
    'おもり',
    ...list(
      setup.weights,
      (w) => [`${w.mass}g`, along(w.z), `高さ ${mm(w.y)}`].join('・'),
      (w, setW) => [
        field('重さ', number(w.mass, 0.1, (v) => setW({ ...w, mass: v! }), { min: 0.1 }), 'g'),
        field('前後', number(w.z, 1, (v) => setW({ ...w, z: v! })), 'mm'),
        field('左右', number(w.x, 1, (v) => setW({ ...w, x: v! })), 'mm'),
        field('高さ', number(w.y, 0.5, (v) => setW({ ...w, y: v! }), { min: 0 }), 'mm'),
      ],
      (items, open) => setList({ weights: items }, open),
      () => ({ mass: 2, x: 0, y: 8, z: 0 }),
      '＋ おもりを足す',
      opened,
    ),
  );

  // The body (#176): numbers for its weight, centre of mass and outline, drawn as a box.
  const bodyBox = el('input', { type: 'checkbox' });
  bodyBox.checked = !!setup.body;
  bodyBox.addEventListener('change', () => set({ body: bodyBox.checked ? standardBody(setup.chassis) : undefined }));
  const b = setup.body;
  const setB = (patch: Partial<NonNullable<MachineSetup['body']>>) => b && set({ body: { ...b, ...patch } });
  const body = section(
    'ボディ',
    el(
      'p',
      { className: 'hint' },
      `ボディは箱で近似し、重さを重心の位置に置きます。箱はフェンスや立体交差の天井に当たります。載せないときは、シャーシの重さにキットのボディ（${GUIDE_BODY_MASS}g、仮）が入っているとみなします。高さは路面から。`,
    ),
    el('label', { className: 'mcheck' }, bodyBox, 'ボディを載せる'),
    ...(b
      ? [
          field('重さ', number(b.mass, 0.1, (v) => setB({ mass: v! }), { min: 0.1 }), 'g'),
          field('長さ', number(b.length, 1, (v) => setB({ length: v! }), { min: 1 }), 'mm'),
          field('幅', number(b.width, 1, (v) => setB({ width: v! }), { min: 1 }), 'mm', `規定 ${REGULATION.width}mm まで`),
          field('厚み', number(b.height, 1, (v) => setB({ height: v! }), { min: 1 }), 'mm', 'ボディの下面から上面まで'),
          field('下面の高さ', number(b.bottom, 0.5, (v) => setB({ bottom: v! }), { min: 0 }), 'mm', `路面からボディの下面まで。上面は規定の ${REGULATION.height}mm まで`),
          field('前後', number(b.z, 1, (v) => setB({ z: v! })), 'mm', 'ボディの真ん中の、シャーシの真ん中からの位置（前が +）'),
          field('重心の高さ', number(b.cg, 0.5, (v) => setB({ cg: v! }), { min: 0 }), 'mm', '路面からボディの重心まで'),
        ]
      : []),
  );

  const bodies: Record<MachineTab, HTMLElement[]> = { basics: [basics, weight], tyres: [tyres], rollers: [rollers], dampers: [dampers], brakes: [brakes], weights: [weights], body: [body] };
  const tabs = el('div', { className: 'mtabs' });
  tabs.setAttribute('role', 'tablist');
  for (const t of MACHINE_TABS) {
    const n = itemCount(setup, t.tab);
    const b = el('button', { type: 'button' }, t.name, ...(n ? [el('span', { className: 'mtab-count' }, String(n))] : []));
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(t.tab === pick.tab));
    b.addEventListener('click', () => setPick({ tab: t.tab, item: null }));
    tabs.append(b);
  }
  root.replaceChildren(tabs, ...bodies[pick.tab]);
}

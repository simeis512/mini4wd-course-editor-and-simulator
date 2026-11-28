import { rollerOwners, type MachineSetup } from '../machine/setup';
import type { MachinePart, MachinePartKind } from '../physics/machine-mesh';

// What is being set up on the machine screen (#174): a group of parts (a
// tab of the settings) and, in a list of them, the one opened. The 3D look
// lights up the parts picked, and a part clicked there picks it.

export type MachineTab = 'basics' | 'tyres' | 'rollers' | 'dampers' | 'brakes' | 'weights' | 'body';

export interface MachinePick {
  tab: MachineTab;
  /** The item opened in a list tab; null with none open. */
  item: number | null;
}

/** The tabs in order, with their names and the parts they hold. */
export const MACHINE_TABS: readonly { tab: MachineTab; name: string; part: MachinePartKind }[] = [
  { tab: 'basics', name: '基本', part: 'chassis' },
  { tab: 'tyres', name: 'タイヤ', part: 'tyre' },
  { tab: 'rollers', name: 'ローラー', part: 'roller' },
  { tab: 'dampers', name: 'マスダンパー', part: 'damper' },
  { tab: 'brakes', name: 'ブレーキ', part: 'brake' },
  { tab: 'weights', name: 'おもり', part: 'weight' },
  { tab: 'body', name: 'ボディ', part: 'body' },
];

/** The tabs that list items, and the setup's list for each. */
const LISTS = { rollers: 'rollers', dampers: 'dampers', brakes: 'brakes', weights: 'weights' } as const;
type ListTab = keyof typeof LISTS;
export const isListTab = (tab: MachineTab): tab is ListTab => tab in LISTS;

/** How many items a tab lists, or null for a tab that is not a list. */
export function itemCount(setup: MachineSetup, tab: MachineTab): number | null {
  return isListTab(tab) ? setup[LISTS[tab]].length : null;
}

/** The pick with an item that no longer exists closed. */
export function clampPick(setup: MachineSetup, pick: MachinePick): MachinePick {
  const n = itemCount(setup, pick.tab);
  return pick.item !== null && (n === null || pick.item >= n) ? { ...pick, item: null } : pick;
}

/** The item a drawn part belongs to: rollers by their pair. */
function itemOf(setup: MachineSetup, part: MachinePart): number | null {
  switch (part.kind) {
    case 'roller':
      return rollerOwners(setup)[part.index] ?? null;
    case 'damper':
    case 'brake':
    case 'weight':
      return part.index;
    default:
      return null;
  }
}

/** What clicking a drawn part picks: its tab, and its item there. */
export function pickOfPart(setup: MachineSetup, part: MachinePart): MachinePick {
  const tab = MACHINE_TABS.find((t) => t.part === part.kind)!.tab;
  return { tab, item: itemOf(setup, part) };
}

/**
 * How a drawn part is lit for a pick: 'item' for the item opened, 'tab'
 * for every part of the tab while none is open, else not at all.
 */
export function lightOf(setup: MachineSetup, pick: MachinePick, part: MachinePart): 'item' | 'tab' | null {
  if (MACHINE_TABS.find((t) => t.tab === pick.tab)!.part !== part.kind) return null;
  if (pick.item === null) return 'tab';
  return itemOf(setup, part) === pick.item ? 'item' : null;
}

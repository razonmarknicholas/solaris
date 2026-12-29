// One small drawing per skill, on a 24 by 24 grid.
import type { SkillKind } from '../sim/agents.ts';

const PATHS: Record<SkillKind, string> = {
  dash: '<path d="M4 6l6 6-6 6M11 6l6 6-6 6"/><path d="M20 6v12"/>',
  flash: '<circle cx="12" cy="12" r="3.5" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2L19 19M19 5l-2.8 2.8M7.8 16.2L5 19"/>',
  overdrive: '<path d="M13 2L5 13h6l-1 9 9-12h-6z" fill="currentColor"/>',
  smoke: '<path d="M7 18a4.5 4.5 0 01-.6-9A6 6 0 0118 8.500a4.800 4.800 0 01-.5 9.500z" fill="currentColor"/>',
  fire: '<path d="M12 2c1 4 6 6 6 12a6 6 0 01-12 0c0-3 2-4 2.500-7 2 1 2.500 2.500 2.500 4C12.500 9 13 5 12 2z" fill="currentColor"/>',
  eclipse: '<circle cx="12" cy="12" r="9"/><path d="M15.500 4.600a8.200 8.200 0 100 14.800 9.500 9.500 0 010-14.800z" fill="currentColor"/>',
  mend: '<path d="M9.500 3h5v6.500H21v5h-6.500V21h-5v-6.500H3v-5h6.500z" fill="currentColor"/>',
  barrier: '<path d="M3 5h18v14H3zM3 12h18M9 5v7M15 5v7M12 12v7"/>',
  revive: '<path d="M3 18h18M6.500 18a5.500 5.500 0 0111 0"/><path d="M12 9V2M8.800 5L12 2l3.200 3M4 11l1.800 1.300M20 11l-1.800 1.300"/>',
  radar: '<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M7.800 16.200a6 6 0 010-8.400M16.200 7.800a6 6 0 010 8.400M4.900 19.100a10 10 0 010-14.200M19.100 4.900a10 10 0 010 14.200"/>',
  shock: '<path d="M2 12h4l2-6 4 13 3.500-10 1.500 3h5"/>',
  sunfall: '<path d="M12 2v13M7 2v9M17 2v9"/><path d="M3 18.500c3-3 15-3 18 0-3 3.500-15 3.500-18 0z" fill="currentColor"/>',
};
export const icon = (kind: SkillKind): string => `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[kind]}</svg>`;

/** Side views of the guns, in WEAPONS order, on a 64 by 20 grid. Filled shapes, so they read at any size. */
const GUNS = [
  // rifle: long barrel, carry handle, magazine, stock
  'M2 8h8l2-2h22l2-2h6l1 2h9v2h8v2h-8l-1 2H36l-2 6h-5l1-6h-6l-3 5h-6l2-5H12l-2 3H3l-1-3z',
  // pistol
  'M20 5h26v5H34l-1 2h-3l-1 6h-7l2-8h-4z',
  // smg
  'M8 7h30l2-2h6v2h8v3h-8l-2 2h-7l-1 6h-5l1-6h-4l-2 4h-5l1-4H10l-2 2H3V9z',
  // shotgun
  'M2 9h10l2-2h40v4H40v2H26l-3 5h-6l2-5h-6l-3 3H3z',
  // sniper
  'M1 9h9l2-1h12V5h14v3h24v2H38l-2 2H25l-2 6h-5l1-6h-6l-3 3H2z',
];
export const gunIcon = (i: number): string => `<svg viewBox="0 0 64 20" aria-hidden="true"><path d="${GUNS[i]}" fill="currentColor" stroke="none"/></svg>`;

/** Touch buttons, on a 24 by 24 grid. */
const PAD: Record<string, string> = {
  fire: '<path d="M10 3h4l1 4v13H9V7z" fill="currentColor" stroke="none"/><path d="M8 21h8"/>',
  jump: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>',
  crouch: '<path d="M6 5l6 6 6-6M6 11l6 6 6-6"/><path d="M5 21h14"/>',
  reload: '<path d="M19 12a7 7 0 11-2.1-5"/><path d="M19 4v4h-4"/>',
  swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  use: '<path d="M8 13V5a1.5 1.5 0 013 0v6M11 10V4a1.5 1.5 0 013 0v7M14 10V5.5a1.5 1.5 0 013 0V14c0 4-2.500 7-6 7s-5-2-6.500-5L3 12.500a1.500 1.500 0 012.400-1.700L8 13"/>',
  scope: '<circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>',
  shop: '<path d="M3 4h3l2.500 11h10L21 7H7"/><circle cx="9.500" cy="19" r="1.500"/><circle cx="17" cy="19" r="1.500"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
};
export const padIcon = (name: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true">${PAD[name] ?? ''}</svg>`;

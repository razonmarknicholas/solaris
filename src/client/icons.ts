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

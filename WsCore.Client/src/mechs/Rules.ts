import mechsJson from '../../../WsServer/WsServer/Games/Mechs/Mechs.json';
import arenaJson from '../../../WsServer/WsServer/Games/Mechs/Arena.json';

export interface MechWeapon {
  kind: 'mg' | 'plasma' | 'rockets';
  name: string;
  interval: number;
  count: number;
  burstInterval: number;
  damage: number;
  speed: number;
  range: number;
  spread: number;
  splash: number;
  barrels: number;
}

export interface MechAbility {
  kind: 'dash' | 'shield' | 'repair';
  name: string;
  cooldown: number;
  duration: number;
  /** Dash distance, dome radius, or the share of hp a repair gives back. */
  power: number;
}

/** One mech of Mechs.json — the same numbers the server plays with. */
export interface MechSpec {
  id: number;
  name: string;
  role: string;
  hp: number;
  speed: number;
  acceleration: number;
  radius: number;
  torsoTurn: number;
  legTurn: number;
  weapon: MechWeapon;
  ability: MechAbility;
}

export interface MechRules {
  respawnSeconds: number;
  spawnProtectionSeconds: number;
  matchSeconds: number;
  resultsSeconds: number;
  kitHealShare: number;
  kitRespawnSeconds: number;
  kitRadius: number;
  mechs: MechSpec[];
}

export interface Obstacle {
  kind: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

export interface ArenaMap {
  half: number;
  limit: number;
  obstacles: Obstacle[];
  spawns: { x: number; z: number }[];
  kits: { x: number; z: number }[];
  decor: { kind: string; x: number; z: number }[];
}

export const rules = mechsJson as MechRules;
export const arena = arenaJson as ArenaMap;

export enum MechKind {
  Wasp = 0,
  Guard = 1,
  Hammer = 2,
}

export const mechSpec = (kind: number): MechSpec => rules.mechs[kind] ?? rules.mechs[0];

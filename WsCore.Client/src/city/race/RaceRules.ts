import type { CityProfile } from '../net/Wire';
import { raceRules } from './Track';

/** What the shop offers for a weapon, from the player's progress. */
export interface WeaponOffer {
  id: number;
  name: string;
  owned: boolean;
  /** The weapon's price (when not owned). */
  price: number;
  /** Rounds in store + the free ones every race gives. */
  forRace: number;
  max: number;
  pack: number;
  packPrice: number;
  /** A pack can still be stored. */
  canStore: boolean;
}

export function weaponOffers(profile: Pick<CityProfile, 'weapons' | 'ammo'>): WeaponOffer[] {
  return raceRules.weapons.map(weapon => {
    const owned = (profile.weapons & (1 << weapon.id)) !== 0 || weapon.id === 0;
    const store = profile.ammo[weapon.id] ?? 0;
    return {
      id: weapon.id,
      name: weapon.name,
      owned,
      price: weapon.price,
      forRace: owned ? Math.min(weapon.max, weapon.free + store) : 0,
      max: weapon.max,
      pack: weapon.pack,
      packPrice: weapon.packPrice,
      canStore: owned && store + weapon.free < weapon.max,
    };
  });
}

export interface ArmorOffer {
  level: number;
  top: number;
  /** Extra health of the level now. */
  hp: number;
  /** The next level's price; null at the top. */
  nextPrice: number | null;
  nextHp: number | null;
}

export function armorOffer(profile: Pick<CityProfile, 'armor'>): ArmorOffer {
  const levels = raceRules.armor;
  const level = Math.min(Math.max(0, profile.armor), levels.length - 1);
  const next = levels[level + 1];
  return {
    level,
    top: levels.length - 1,
    hp: levels[level].hp,
    nextPrice: next ? next.price : null,
    nextHp: next ? next.hp : null,
  };
}

/** A race time, m:ss.d. */
export function raceTime(seconds: number): string {
  if (!(seconds >= 0)) return '—';
  const whole = Math.floor(seconds);
  const tenths = Math.floor((seconds - whole) * 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${tenths}`;
}

/** Whole seconds left, counted up (3, 2, 1 — not 2, 1, 0). */
export const secondsLeft = (seconds: number) => Math.max(0, Math.ceil(seconds - 0.001));

/** The start lights: "3", "2", "1" during the countdown, then "Старт!" for a moment. */
export function startLight(phaseLeft: number, sinceStart: number): string | null {
  if (phaseLeft > 0) return String(secondsLeft(phaseLeft));
  return sinceStart < 0.8 ? 'Старт!' : null;
}

/** The prize for a place (0-based) and that many kills, as the server pays it. */
export const prizeFor = (place: number, kills: number) =>
  raceRules.rewards[Math.min(place, raceRules.rewards.length - 1)] + kills * raceRules.killReward;

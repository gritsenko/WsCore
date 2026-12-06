import type { CityProfile } from '../CityBridge';
import { carSpecs, type CarSpec } from '../Driving';
import { money } from './Format';

/** The car must stand still (slower than this) on the pad to use the garage. */
export const garageSpeed = 1.5;
/** When money is short the taxi is repaired for free down to this much damage. */
export const insuredDamage = 50;

export interface Zone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function inZone(x: number, z: number, zone: Zone): boolean {
  return x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ;
}

export const owns = (profile: CityProfile, car: number): boolean =>
  (profile.ownedCars & (1 << car)) !== 0 || car === 0;

export type CarOffer =
  | { kind: 'selected'; label: string }
  | { kind: 'select'; label: string }
  | { kind: 'buy'; label: string; affordable: boolean };

/** What a car's card offers this driver. */
export function carOffer(profile: CityProfile, spec: CarSpec): CarOffer {
  if (profile.selectedCar === spec.id) return { kind: 'selected', label: 'Выбрана' };
  if (owns(profile, spec.id)) return { kind: 'select', label: 'Выбрать' };
  return {
    kind: 'buy',
    label: `Купить · ${money(spec.price)}`,
    affordable: profile.money >= spec.price,
  };
}

export interface RepairOffer {
  label: string;
  enabled: boolean;
  /** What it will cost. */
  cost: number;
}

/**
 * The repair button for the selected car, by the server's rules: a percent of damage costs
 * the car's rate; short of money, as much as the money buys is repaired — and the taxi is
 * brought down to 50 % for free, so nobody is stuck with a wreck and no money.
 */
export function repairOffer(profile: CityProfile): RepairOffer {
  const spec = carSpecs[profile.selectedCar] ?? carSpecs[0];
  const damage = profile.damage[spec.id] ?? 0;
  if (damage <= 0) return { label: 'Машина цела', enabled: false, cost: 0 };
  const full = damage * spec.repairPerPercent;
  if (profile.money >= full)
    return { label: `Отремонтировать за ${money(full)}`, enabled: true, cost: full };
  const percent = Math.floor(profile.money / spec.repairPerPercent);
  const cost = percent * spec.repairPerPercent;
  if (spec.id === 0 && damage - percent > insuredDamage) {
    return {
      label:
        cost > 0
          ? `Починить до ${insuredDamage} % за ${money(cost)} · страховка`
          : `Починить до ${insuredDamage} % бесплатно · страховка`,
      enabled: true,
      cost,
    };
  }
  if (percent <= 0) return { label: 'Не хватает денег на ремонт', enabled: false, cost: 0 };
  return { label: `Починить на ${percent} % за ${money(cost)}`, enabled: true, cost };
}

/** A car's four bars, 0..1 against the best car in each. */
export function carStats(spec: CarSpec): { label: string; value: number }[] {
  const best = (pick: (car: CarSpec) => number) => Math.max(...carSpecs.map(pick));
  return [
    { label: 'Скорость', value: spec.maxSpeed / best(car => car.maxSpeed) },
    { label: 'Разгон', value: spec.acceleration / best(car => car.acceleration) },
    { label: 'Управление', value: spec.turn / best(car => car.turn) },
    { label: 'Прочность', value: spec.durability / best(car => car.durability) },
  ];
}

/** «Посылки ×1,6» — what the car earns more on, or nothing. */
export function carPerk(spec: CarSpec): string {
  const rate = (value: number) => `×${String(value).replace('.', ',')}`;
  const perks: string[] = [];
  if (spec.passengerRate !== 1) perks.push(`Пассажиры ${rate(spec.passengerRate)}`);
  if (spec.parcelRate !== 1) perks.push(`Посылки ${rate(spec.parcelRate)}`);
  return perks.join(' · ') || 'Без надбавок';
}

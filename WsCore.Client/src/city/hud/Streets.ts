/**
 * Words for places and people the HUD talks about: the district's streets have names (the
 * page's own — the server knows only coordinates) and a passenger has a face and a name, both
 * picked from the order's id, so every driver sees the same ones.
 */

export interface StreetLayout {
  /** The road axes, west to east for the avenues (x) and north to south for the streets (z). */
  roadCenters: readonly number[];
  roadWidth: number;
  sidewalk: number;
}

/** Avenues run north–south (constant x), west to east. */
const avenues = ['Литейный пр.', 'Неоновый пр.', 'Пр. Труб', 'Кислотный пр.'];
/** Streets run east–west (constant z), north to south. */
const streets = ['Ржавая ул.', 'Ул. Смога', 'Сигнальная ул.', 'Вокзальная ул.'];
/** A house number for every this many units along a street. */
const houseStep = 7;

const nearestIndex = (axes: readonly number[], value: number) => {
  let best = 0;
  for (let i = 1; i < axes.length; i++)
    if (Math.abs(axes[i] - value) < Math.abs(axes[best] - value)) best = i;
  return best;
};

/**
 * «Неоновый пр. / Ул. Смога» at a crossing, «Ул. Смога, 14» along a street (odd numbers on
 * the north / west side, even on the other).
 */
export function placeName(x: number, z: number, layout: StreetLayout): string {
  const { roadCenters } = layout;
  const ax = nearestIndex(roadCenters, x);
  const az = nearestIndex(roadCenters, z);
  const acrossAvenue = x - roadCenters[ax];
  const acrossStreet = z - roadCenters[az];
  const corner = layout.roadWidth / 2 + layout.sidewalk + 3;
  // A name never breaks inside: «Ул. Смога, 14» wraps only as a whole.
  const glue = (name: string) => name.replace(/ /g, '\u00a0');
  const avenue = glue(avenues[ax] ?? `Пр. ${ax + 1}`);
  const street = glue(streets[az] ?? `Ул. ${az + 1}`);
  if (Math.abs(acrossAvenue) < corner && Math.abs(acrossStreet) < corner)
    return `${avenue} / ${street}`;
  const onAvenue = Math.abs(acrossAvenue) < Math.abs(acrossStreet);
  const along = onAvenue ? z : x;
  const across = onAvenue ? acrossAvenue : acrossStreet;
  const start = roadCenters[0] - houseStep;
  const pair = Math.max(0, Math.floor((along - start) / houseStep));
  const number = pair * 2 + (across < 0 ? 1 : 2);
  return `${onAvenue ? avenue : street},\u00a0${number}`;
}

/** Passenger portraits in hud/sprites/portraits.png, in its order. */
export const portraitCount = 8;
/** Two names per portrait, in the portraits' order. */
const passengerNames: readonly (readonly [string, string])[] = [
  ['Нова', 'Кира'],
  ['Степан Ильич', 'Дед Матвей'],
  ['Ося', 'Тим'],
  ['Аркадий', 'Г-н Ланской'],
  ['Рикки', 'Шрам'],
  ['Ирма', 'Вега'],
  ['Бригадир Гоша', 'Рустам'],
  ['Лёва', 'Макс'],
];

/** The face and the name of the passenger of an order. */
export function passenger(orderId: number): { portrait: number; name: string } {
  const id = Math.max(0, Math.floor(orderId));
  const portrait = id % portraitCount;
  return { portrait, name: passengerNames[portrait][Math.floor(id / portraitCount) % 2] };
}

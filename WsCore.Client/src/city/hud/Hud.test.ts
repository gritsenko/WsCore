import { describe, expect, it } from 'vitest';
import { CargoKind, CityNoticeKind, cityTipFlag, type CityProfile } from '../net/Wire';
import { carSpecs } from '../Driving';
import { arrowRows, arrowSize, nearest, ringArrow } from './Arrow';
import { countdown, money, orderClock, streakBonus } from './Format';
import { carOffer, carPerk, carStats, evacuationPrice, inZone, repairOffer } from './GarageRules';
import { fromMinimap, terrainAt, toMinimap, type MapLayout } from './MinimapMath';
import { toastFor } from './Notices';

const profile = (changes: Partial<CityProfile> = {}): CityProfile => ({
  money: 0,
  ownedCars: 1,
  selectedCar: 0,
  damage: [0, 0, 0],
  orderId: 0,
  orderKind: CargoKind.None,
  orderX: 0,
  orderZ: 0,
  orderReward: 0,
  orderDeadlineMs: 0,
  orderTipMs: 0,
  quality: 100,
  streak: 0,
  deliveries: 0,
  earned: 0,
  cooldownUntilMs: 0,
  weapons: 1,
  armor: 0,
  ammo: [0, 0, 0],
  races: 0,
  raceWins: 0,
  ...changes,
});

describe('city hud: formats', () => {
  it('writes money in whole credits with the thousands apart', () => {
    expect(money(0)).toBe('0\u00a0¤');
    expect(money(84)).toBe('84\u00a0¤');
    expect(money(1250)).toBe('1\u00a0250\u00a0¤');
    expect(money(1234567.4)).toBe('1\u00a0234\u00a0567\u00a0¤');
  });

  it('counts a timer down, rounding up', () => {
    expect(countdown(65_000)).toBe('1:05');
    expect(countdown(900)).toBe('0:01');
    expect(countdown(0)).toBe('0:00');
    expect(countdown(-5)).toBe('0:00');
  });

  it('shows the tip window first, then the deadline, then lateness', () => {
    // A 40 s limit taken at t = 0: the tip until 28 s, the deadline at 40 s.
    const early = orderClock(8_000, 28_000, 40_000);
    expect(early).toMatchObject({ phase: 'tip', text: '0:20' });
    expect(early.left).toBeCloseTo(0.8);
    expect(early.tipEdge).toBeCloseTo(0.3);
    expect(orderClock(30_000, 28_000, 40_000)).toMatchObject({ phase: 'normal', text: '0:10' });
    expect(orderClock(41_000, 28_000, 40_000)).toMatchObject({ phase: 'late', left: 0 });
  });

  it('adds 5 % a delivery to the streak bonus, up to 50 %', () => {
    expect(streakBonus(0)).toBe(0);
    expect(streakBonus(3)).toBe(15);
    expect(streakBonus(40)).toBe(50);
  });
});

describe('city hud: the arrow', () => {
  const from = { x: 500, y: 400 };

  it('is not needed while the target is within the ring round the car', () => {
    const arrow = ringArrow(from, { x: 560, y: 420 }, 1000, 800, 40);
    expect(arrow.inside).toBe(true);
  });

  it('sits on the ring towards a target out of it and points at it', () => {
    // 800 high: the ring is 0.42 × 800 = 336 round the car (the room is 360 − 40 = 360).
    const right = ringArrow(from, { x: 3000, y: 400 }, 1000, 800, 40);
    expect(right.inside).toBe(false);
    expect(right.radius).toBeCloseTo(336);
    expect(right.x).toBeCloseTo(836);
    expect(right.y).toBeCloseTo(400);
    expect(right.angle).toBeCloseTo(0);
    const up = ringArrow(from, { x: 500, y: -900 }, 1000, 800, 40);
    expect(up.y).toBeCloseTo(64);
    expect(up.angle).toBeCloseTo(-Math.PI / 2);
    const corner = ringArrow(from, { x: -2000, y: 2900 }, 1000, 800, 40);
    expect(Math.hypot(corner.x - from.x, corner.y - from.y)).toBeCloseTo(336);
    expect(corner.angle).toBeCloseTo((3 * Math.PI) / 4);
  });

  it('keeps the ring on screen for a car near an edge, down to a smallest ring', () => {
    const near = ringArrow({ x: 500, y: 300 }, { x: 500, y: -2000 }, 1000, 800, 40);
    expect(near.radius).toBeCloseTo(260);
    const edge = ringArrow({ x: 500, y: 20 }, { x: 500, y: -2000 }, 1000, 800, 40);
    expect(edge.radius).toBeCloseTo(0.22 * 800);
  });

  it('draws the arrow as square pixels for its direction: outlined, pointing the way', () => {
    const right = arrowRows(0);
    expect(right).toHaveLength(arrowSize);
    expect(right.every(row => row.length === arrowSize)).toBe(true);
    const middle = right[(arrowSize - 1) / 2];
    // The tip is on the right of the middle row, the tail on its left; an outline round both.
    expect(middle.lastIndexOf('f')).toBeGreaterThan(middle.lastIndexOf('o') - 2);
    expect(middle.indexOf('o')).toBeLessThan(middle.indexOf('f'));
    expect(middle.indexOf('f')).toBeLessThan(3);
    // Pointing down: the same picture turned a quarter, within a pixel.
    const down = arrowRows(Math.PI / 2);
    const column = down.map(row => row[(arrowSize - 1) / 2]).join('');
    expect(column.replace(/s/g, 'f')).toBe(middle.replace(/s/g, 'f'));
    // The fill has a shaded half.
    expect(right.join('')).toContain('s');
  });

  it('picks the nearest order', () => {
    const orders = [
      { id: 1, x: 50, z: 0 },
      { id: 2, x: -5, z: 8 },
    ];
    expect(nearest(orders, 0, 0)?.id).toBe(2);
    expect(nearest([], 0, 0)).toBeNull();
  });
});

describe('city hud: the minimap', () => {
  const map: MapLayout = {
    limit: 63,
    roadCenters: [-48, 0, 48],
    roadWidth: 12,
    buildings: [{ x: 20, z: -29, width: 20, depth: 20 }],
    garage: { minX: -25, maxX: -7, minZ: 41, maxZ: 47 },
  };

  it('shows the district north up, like the camera: it fills the map', () => {
    expect(toMinimap(0, 0, 72, 63)).toEqual({ x: 36, y: 36 });
    expect(toMinimap(-63, -63, 72, 63)).toEqual({ x: 0, y: 0 }); // north-west: top left
    expect(toMinimap(63, 63, 72, 63)).toEqual({ x: 72, y: 72 }); // south-east: bottom right
    expect(toMinimap(63, -63, 72, 63)).toEqual({ x: 72, y: 0 });
    expect(toMinimap(0, 63, 72, 63)).toEqual({ x: 36, y: 72 }); // south: bottom
  });

  it('maps a pixel back to the world', () => {
    const at = toMinimap(17, -42, 144, 63);
    const back = fromMinimap(at.x, at.y, 144, 63);
    expect(back.x).toBeCloseTo(17);
    expect(back.z).toBeCloseTo(-42);
  });

  it('tells roads, buildings, the garage pad and what is outside', () => {
    expect(terrainAt(0, 20, map)).toBe('road');
    expect(terrainAt(20, -29, map)).toBe('building');
    expect(terrainAt(-16, 44, map)).toBe('garage');
    expect(terrainAt(24, 24, map)).toBe('ground');
    expect(terrainAt(70, 0, map)).toBe('outside');
  });
});

describe('city hud: notices', () => {
  it('has words for every notice the server sends', () => {
    const kinds = Object.values(CityNoticeKind).filter(kind => typeof kind === 'number');
    expect(kinds.length).toBeGreaterThanOrEqual(13);
    for (const kind of kinds) {
      const toast = toastFor({ kind: kind as CityNoticeKind, amount: 50, arg: 1 });
      expect(toast?.text, CityNoticeKind[kind as number]).toBeTruthy();
    }
    expect(toastFor({ kind: 99 as CityNoticeKind, amount: 0, arg: 0 })).toBeNull();
  });

  it('names the amounts', () => {
    const delivered = { kind: CityNoticeKind.Delivered, amount: 84, arg: CargoKind.Passenger };
    expect(toastFor({ ...delivered, arg: CargoKind.Passenger | cityTipFlag })).toEqual({
      text: '+84\u00a0¤ · чаевые',
      tone: 'good',
    });
    expect(toastFor(delivered, { tipped: true })).toEqual({
      text: '+84\u00a0¤ · чаевые',
      tone: 'good',
    });
    expect(toastFor(delivered)?.text).toBe('+84\u00a0¤ · доставлено');
    expect(toastFor({ kind: CityNoticeKind.PedestrianFine, amount: 50, arg: 0 })).toEqual({
      text: 'Штраф 50\u00a0¤ — осторожнее с пешеходами',
      tone: 'bad',
    });
    expect(toastFor({ kind: CityNoticeKind.Crash, amount: 7, arg: 0 })?.text).toBe(
      'Удар! Урон +7 %'
    );
    expect(toastFor({ kind: CityNoticeKind.Bought, amount: 800, arg: 1 })?.text).toBe(
      'Куплена: Фургон «Атлант» · −800\u00a0¤'
    );
    expect(toastFor({ kind: CityNoticeKind.OrderTaken, amount: 0, arg: 2 })?.text).toContain(
      'Посылка'
    );
    // A fine from an empty wallet, a repair nobody paid for, what the insurance took off.
    expect(toastFor({ kind: CityNoticeKind.PedestrianFine, amount: 0, arg: 0 })?.text).toBe(
      'Сбит пешеход — осторожнее!'
    );
    expect(toastFor({ kind: CityNoticeKind.Repaired, amount: 0, arg: 0 })).toBeNull();
    expect(toastFor({ kind: CityNoticeKind.FreeRepair, amount: 30, arg: 0 })?.text).toBe(
      'Страховка: −30 % урона бесплатно'
    );
    expect(toastFor({ kind: CityNoticeKind.NotEnoughMoney, amount: 240, arg: 0 })?.text).toBe(
      'Не хватает денег — нужно 240\u00a0¤'
    );
  });
});

describe('city hud: the garage', () => {
  const [taxi, van, sports] = carSpecs;

  it('offers to buy, select, or nothing for the car driven', () => {
    const p = profile({ money: 900, ownedCars: 0b011, selectedCar: 1 });
    expect(carOffer(p, van)).toEqual({ kind: 'selected', label: 'Выбрана' });
    expect(carOffer(p, taxi)).toEqual({ kind: 'select', label: 'Выбрать' });
    expect(carOffer(p, sports)).toEqual({
      kind: 'buy',
      label: 'Купить · 3\u00a0000\u00a0¤',
      affordable: false,
    });
    expect(carOffer(profile({ money: 800 }), van)).toMatchObject({ kind: 'buy', affordable: true });
  });

  it('prices a repair by the damage and the car', () => {
    expect(repairOffer(profile())).toMatchObject({ enabled: false, label: 'Машина цела' });
    expect(repairOffer(profile({ money: 500, damage: [40, 0, 0] }))).toEqual({
      label: 'Отремонтировать за 120\u00a0¤',
      enabled: true,
      cost: 120,
    });
    const fast = profile({ money: 500, ownedCars: 0b101, selectedCar: 2, damage: [0, 0, 40] });
    expect(repairOffer(fast).cost).toBe(240);
  });

  it('repairs as far as the money goes, and the taxi to 50 % for nothing', () => {
    const van = profile({ money: 31, ownedCars: 0b011, selectedCar: 1, damage: [0, 80, 0] });
    expect(repairOffer(van)).toEqual({
      label: 'Починить на 10 % за 30\u00a0¤',
      enabled: true,
      cost: 30,
    });
    expect(repairOffer({ ...van, money: 2 })).toMatchObject({ enabled: false });
    expect(repairOffer(profile({ money: 0, damage: [90, 0, 0] }))).toEqual({
      label: 'Починить до 50 % бесплатно · страховка',
      enabled: true,
      cost: 0,
    });
    // At 50 % or less the insurance has nothing to add.
    expect(repairOffer(profile({ money: 0, damage: [50, 0, 0] }))).toMatchObject({
      enabled: false,
    });
  });

  it('describes the cars', () => {
    expect(carStats(sports).map(stat => stat.value)).toEqual([1, 1, 1, 0.8 / 1.8]);
    expect(carStats(taxi)[0].value).toBeCloseTo(31 / 38);
    expect(carPerk(van)).toBe('Посылки ×1,6');
    expect(carPerk(sports)).toBe('Пассажиры ×1,4');
    expect(carPerk(taxi)).toBe('Без надбавок');
  });

  it('knows the pad', () => {
    const zone = { minX: -25, maxX: -7, minZ: 41, maxZ: 47 };
    expect(inZone(-16, 44, zone)).toBe(true);
    expect(inZone(-6, 44, zone)).toBe(false);
    expect(inZone(-16, 48, zone)).toBe(false);
  });
});

describe('the tow truck', () => {
  it('costs what the server takes: a tenth of the wallet, at most 150, nothing when broke', () => {
    // The same samples as CityGameplayTests.
    expect([0, 99, 800, 5000].map(evacuationPrice)).toEqual([0, 9, 80, 150]);
  });

  it('says what it cost and what became of the order', () => {
    const towed = (amount: number, arg: number) =>
      toastFor({ kind: CityNoticeKind.Evacuated, amount, arg })!.text;
    expect(towed(80, CargoKind.Passenger)).toContain('пассажир ждёт другое такси');
    expect(towed(80, CargoKind.Passenger)).toContain('−');
    expect(towed(0, CargoKind.None)).toBe('Эвакуатор доставил в гараж · бесплатно');
  });
});

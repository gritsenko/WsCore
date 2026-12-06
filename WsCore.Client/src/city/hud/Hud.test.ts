import { describe, expect, it } from 'vitest';
import { CargoKind, CityNoticeKind, cityTipFlag, type CityProfile } from '../CityBridge';
import { carSpecs } from '../Driving';
import { edgeArrow, nearest } from './Arrow';
import { countdown, money, orderClock, streakBonus } from './Format';
import { carOffer, carPerk, carStats, inZone, repairOffer } from './GarageRules';
import { fromMinimap, terrainAt, toMinimap, type MapLayout } from './MinimapMath';
import { toastFor } from './Notices';

const profile = (changes: Partial<CityProfile> = {}): CityProfile => ({
  money: 0,
  ownedCars: 1,
  selectedCar: 0,
  damage: [0, 0, 0],
  saved: true,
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
  cooldownUntilMs: 0,
  ...changes,
});

describe('city hud: formats', () => {
  it('writes money in whole roubles with the thousands apart', () => {
    expect(money(0)).toBe('0\u00a0₽');
    expect(money(84)).toBe('84\u00a0₽');
    expect(money(1250)).toBe('1\u00a0250\u00a0₽');
    expect(money(1234567.4)).toBe('1\u00a0234\u00a0567\u00a0₽');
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
  const insets = { left: 30, right: 30, top: 100, bottom: 60 };
  const from = { x: 200, y: 300 };

  it('is not needed while the target is on screen', () => {
    expect(edgeArrow(from, { x: 250, y: 320 }, 400, 600, insets).inside).toBe(true);
  });

  it('sits on the edge towards a target off screen and points at it', () => {
    const right = edgeArrow(from, { x: 1200, y: 300 }, 400, 600, insets);
    expect(right).toMatchObject({ inside: false, x: 370, y: 300 });
    expect(right.angle).toBeCloseTo(0);
    const up = edgeArrow(from, { x: 200, y: -900 }, 400, 600, insets);
    expect(up).toMatchObject({ inside: false, x: 200, y: 100 });
    expect(up.angle).toBeCloseTo(-Math.PI / 2);
    const corner = edgeArrow(from, { x: -800, y: 1300 }, 400, 600, insets);
    expect(corner.x).toBeCloseTo(30);
    expect(corner.y).toBeCloseTo(470);
    expect(corner.angle).toBeCloseTo((3 * Math.PI) / 4);
  });

  it('keeps out of the margins even for a target that is on screen under a panel', () => {
    const arrow = edgeArrow(from, { x: 200, y: 40 }, 400, 600, insets);
    expect(arrow).toMatchObject({ inside: false, x: 200, y: 100 });
  });

  it('stops short of a panel in a corner', () => {
    const panel = { left: 300, top: 0, right: 400, bottom: 250 };
    // Up and to the right, the line would end on the panel: the arrow waits at its edge.
    const arrow = edgeArrow(from, { x: 500, y: 0 }, 400, 600, insets, [panel]);
    expect(arrow.inside).toBe(false);
    expect(arrow.x).toBeCloseTo(300);
    expect(arrow.y).toBeCloseTo(200);
    // A target on screen but under the panel still gets an arrow.
    expect(edgeArrow(from, { x: 350, y: 150 }, 400, 600, insets, [panel]).inside).toBe(false);
    // A line that misses the panel is not changed by it.
    expect(edgeArrow(from, { x: 1200, y: 300 }, 400, 600, insets, [panel]).x).toBe(370);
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

  it('turns the district like the camera: its corners touch the middles of the sides', () => {
    expect(toMinimap(0, 0, 72, 63)).toEqual({ x: 36, y: 36 });
    expect(toMinimap(-63, -63, 72, 63)).toEqual({ x: 36, y: 0 }); // far corner: top
    expect(toMinimap(63, 63, 72, 63)).toEqual({ x: 36, y: 72 }); // near corner: bottom
    expect(toMinimap(63, -63, 72, 63)).toEqual({ x: 72, y: 36 });
    expect(toMinimap(-63, 63, 72, 63)).toEqual({ x: 0, y: 36 });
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
      text: '+84\u00a0₽ · чаевые',
      tone: 'good',
    });
    expect(toastFor(delivered, { tipped: true })).toEqual({
      text: '+84\u00a0₽ · чаевые',
      tone: 'good',
    });
    expect(toastFor(delivered)?.text).toBe('+84\u00a0₽ · доставлено');
    expect(toastFor({ kind: CityNoticeKind.PedestrianFine, amount: 50, arg: 0 })).toEqual({
      text: 'Штраф 50\u00a0₽ — осторожнее с пешеходами',
      tone: 'bad',
    });
    expect(toastFor({ kind: CityNoticeKind.Crash, amount: 7, arg: 0 })?.text).toBe(
      'Удар! Урон +7 %'
    );
    expect(toastFor({ kind: CityNoticeKind.Bought, amount: 800, arg: 1 })?.text).toBe(
      'Куплена: Фургон «Груз» · −800\u00a0₽'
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
      'Не хватает денег — нужно 240\u00a0₽'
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
      label: 'Купить · 3\u00a0000\u00a0₽',
      affordable: false,
    });
    expect(carOffer(profile({ money: 800 }), van)).toMatchObject({ kind: 'buy', affordable: true });
  });

  it('prices a repair by the damage and the car', () => {
    expect(repairOffer(profile())).toMatchObject({ enabled: false, label: 'Машина цела' });
    expect(repairOffer(profile({ money: 500, damage: [40, 0, 0] }))).toEqual({
      label: 'Отремонтировать за 120\u00a0₽',
      enabled: true,
      cost: 120,
    });
    const fast = profile({ money: 500, ownedCars: 0b101, selectedCar: 2, damage: [0, 0, 40] });
    expect(repairOffer(fast).cost).toBe(240);
  });

  it('repairs as far as the money goes, and the taxi to 50 % for nothing', () => {
    const van = profile({ money: 31, ownedCars: 0b011, selectedCar: 1, damage: [0, 80, 0] });
    expect(repairOffer(van)).toEqual({
      label: 'Починить на 10 % за 30\u00a0₽',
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

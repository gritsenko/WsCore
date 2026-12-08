import { describe, expect, it } from 'vitest';
import {
  CargoKind,
  CityAction,
  CityNoticeKind,
  Down,
  RacePhase,
  readData,
  readFrame,
  readRaceFrame,
  ShotKind,
  Watching,
  WalkerState,
  writeAction,
  writeHello,
  writeKeys,
} from './Wire';

// The same bytes as the server's CityWireTests.
const hex = (text: string) => Uint8Array.from(text.match(/../g)!.map(b => parseInt(b, 16)));

describe('city wire', () => {
  it('writes keys, hello and actions', () => {
    expect([...writeKeys(17)]).toEqual([1, 17]);
    expect([...writeKeys(255)]).toEqual([1, 31]);
    expect([...writeKeys(255, true)]).toEqual([1, 255]);
    expect([...writeAction(CityAction.RaceEnter, 0)]).toEqual([3, 5, 0]);
    expect([...writeHello()]).toEqual([2]);
    expect([...writeAction(CityAction.Buy, 2)]).toEqual([3, 1, 2]);
  });

  it('reads a welcome and a notice', () => {
    expect(readData(new Uint8Array([1, 9, 0, 0, 0, 0]))).toEqual({
      kind: Down.Welcome,
      welcome: { carId: 9, watching: Watching.None },
    });
    expect(readData(hex('0302CEFFFFFF81'))).toEqual({
      kind: Down.Notice,
      notice: { kind: CityNoticeKind.Delivered, amount: -50, arg: 0x81 },
    });
  });

  it('reads a profile', () => {
    const message = readData(
      hex(
        '02D204000003010300190007000000000000000088B3400200000000004CCD40' +
          '00000000000000000000000000000000000000000000000000000000000000000064' +
          '0301640002000400000001000000'
      )
    );
    expect(message).toEqual({
      kind: Down.Profile,
      profile: {
        money: 1234,
        ownedCars: 3,
        selectedCar: 1,
        damage: [0, 25, 0],
        deliveries: 7,
        earned: 5000,
        streak: 2,
        cooldownUntilMs: 15000,
        orderId: 0,
        orderKind: CargoKind.None,
        orderX: 0,
        orderZ: 0,
        orderReward: 0,
        orderDeadlineMs: 0,
        orderTipMs: 0,
        quality: 100,
        weapons: 3,
        armor: 1,
        ammo: [100, 2, 0],
        races: 4,
        raceWins: 1,
      },
    });
    // An older server's profile (no stadium part) still reads.
    const old = readData(
      hex(
        '02D204000003010300190007000000000000000088B3400200000000004CCD40' +
          '00000000000000000000000000000000000000000000000000000000000000000064'
      )
    );
    expect(old?.kind === Down.Profile && old.profile.weapons).toBe(1);
  });

  it('reads the race messages', () => {
    expect(readData(hex('040300000002000000000401010900000000050006D090D0BDD18F'))).toEqual({
      kind: Down.RaceState,
      race: {
        raceId: 3,
        phase: RacePhase.Racing,
        phaseLeft: 0,
        laps: 4,
        capacity: 1,
        entrants: [{ id: 9, flags: 0, color: 5, model: 0, name: 'Аня' }],
      },
    });
    expect(readData(hex('0601090000000000000080BF000000000006D090D0BDD18F'))).toEqual({
      kind: Down.RaceResults,
      results: [{ id: 9, place: 0, flags: 0, finishSeconds: -1, kills: 0, prize: 0, name: 'Аня' }],
    });
    const self = readData(
      hex('0500007A420000FA420728000100010001000000000000000000000000000100000000')
    );
    expect(self?.kind === Down.RaceSelf && self.self).toEqual({
      hp: 62.5,
      maxHp: 125,
      weapons: 7,
      ammo: [40, 1, 0],
      lap: 1,
      place: 0,
      racers: 1,
      kills: 0,
      nitro: 0,
      shield: 0,
      down: 0,
      nextCheckpoint: 1,
      raceSeconds: 0,
    });
    const frame = readRaceFrame(
      hex(
        '02000000000070A74002000000000109000000050000320100' +
          '0000F0C1000078C20000000000004841000000C0' +
          '010100010000F0C1333381C20000' +
          '0102000000F0C19A996DC200' +
          '12010101010101010101010101010101010101'
      )
    )!;
    expect(frame.serverTimeMs).toBe(3000);
    expect(frame.phase).toBe(RacePhase.Racing);
    expect(frame.racers).toEqual([
      {
        id: 9,
        color: 5,
        model: 0,
        flags: 0,
        hp: 50,
        lap: 1,
        place: 0,
        x: -30,
        z: -62,
        heading: 0,
        speed: 12.5,
        slip: -2,
      },
    ]);
    expect(frame.shots).toHaveLength(1);
    expect(frame.shots[0]).toMatchObject({ id: 1, kind: ShotKind.Rocket, x: -30, heading: 0 });
    expect(frame.shots[0].z).toBeCloseTo(-64.6, 4);
    expect(frame.mines[0]).toMatchObject({ id: 2, x: -30, armed: false });
    expect(frame.mines[0].z).toBeCloseTo(-59.4, 4);
    expect(frame.bonuses).toEqual(new Array(18).fill(true));
    expect(readRaceFrame(hex('0100'))).toBeNull();
  });

  it('reads a frame', () => {
    const state = readFrame(
      hex(
        '0100000000000000000109000000030119010000C03F000010C00000003F000080400000C0BF06D090D0BDD18F' +
          '010300000020410000A0C100400000D04002010104000000803E00000041008001C8' +
          '01050000000200004041000040C02A000000'
      ),
      9
    );
    expect(state).toEqual({
      clientId: 9,
      serverTimeMs: 0,
      cars: [
        {
          clientId: 9,
          color: 3,
          model: 1,
          damage: 25,
          cargo: CargoKind.Passenger,
          x: 1.5,
          z: -2.25,
          heading: 0.5,
          speed: 4,
          slip: -1.5,
          name: 'Аня',
        },
      ],
      traffic: [{ id: 3, x: 10, z: -20, heading: Math.PI / 2, speed: 6.5, color: 2, ghost: true }],
      walkers: [{ id: 4, x: 0.25, z: 8, heading: Math.PI, state: WalkerState.Standing, look: 200 }],
      orders: [{ id: 5, kind: CargoKind.Parcel, x: 12, z: -3, reward: 42 }],
    });
  });

  it('drops anything short, long or unknown', () => {
    expect(readData(new Uint8Array([1, 9, 0, 0]))).toBeNull();
    expect(readData(new Uint8Array([1, 9, 0, 0, 0, 0, 0]))).toBeNull();
    expect(readData(new Uint8Array([7]))).toBeNull();
    expect(readFrame(new Uint8Array([1, 0, 0]), 0)).toBeNull();
    expect(readFrame(new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 0)).toBeNull();
    expect(readFrame(new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 0)).not.toBeNull();
  });
});

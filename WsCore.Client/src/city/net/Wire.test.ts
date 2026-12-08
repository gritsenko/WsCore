import { describe, expect, it } from 'vitest';
import {
  CargoKind,
  CityAction,
  CityNoticeKind,
  Down,
  readData,
  readFrame,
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
          '00000000000000000000000000000000000000000000000000000000000000000064'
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
      },
    });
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

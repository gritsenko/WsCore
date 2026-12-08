import { describe, expect, it } from 'vitest';
import { DriveKey } from './net/Wire';
import { mapCollision, PredictedCar, simStep, stepCar, type CarState } from './Driving';

/**
 * The page and the server over a slow link: the server runs CityDriving's rules (33 ms
 * ticks, keys forgotten after 0.4 s, a snapshot every 2nd tick), keys and snapshots each
 * travel `oneWay` ms plus jitter, in order (a WebSocket is TCP).
 */
interface Link {
  oneWay: number;
  jitter: number;
  seed?: number;
  /** Obstacles only the server has (the page missed them). */
  serverOnly?: boolean;
  /** Nothing gets through in [from, to) ms; what was sent arrives right after. */
  stall?: [number, number];
}

function drive(script: (t: number) => number, link: Link) {
  const { oneWay, jitter, seed = 1, stall } = link;
  let random = seed;
  const noise = () => {
    random = (random * 16807) % 2147483647;
    return (random / 2147483647) * jitter;
  };
  // A post the car grazes (it slides round it); with `serverOnly`, a barrier across the lane
  // that stops the car — and only the server has it.
  const post = link.serverOnly
    ? mapCollision(63, [{ x: 20, z: 0, width: 0.5, depth: 8 }])
    : mapCollision(63, [{ x: 20, z: 0.6, width: 0.5, depth: 0.5 }]);
  const pageCollision = link.serverOnly ? mapCollision(63, []) : post;
  const through = (at: number) => (stall && at >= stall[0] && at < stall[1] ? stall[1] + 1 : at);
  let lastSnapshot = 0;
  const start: CarState = { x: 0, z: 0, heading: Math.PI / 2, speed: 0 };
  const server = { ...start };
  const local = new PredictedCar(start);
  const pose = { ...start };
  const uplink: { at: number; keys: number }[] = [];
  const downlink: { at: number; state: CarState; time: number }[] = [];
  let serverKeys = 0;
  let lastKeysAt = -Infinity;
  let lastSent = -Infinity;
  let sentKeys = -1;
  let tick = 0;
  let upLast = 0;
  let downLast = 0;
  let biggestJump = 0;
  let bigJumps = 0;
  const trace: string[] = [];
  let previous = { ...pose };
  for (let frame = 1; frame <= 60 * 6; frame++) {
    const now = (frame * 1000) / 60;
    // As main.ts: a link silent for 400 ms lets go of the keys.
    const keys = now - lastSnapshot > 400 ? 0 : script(now / 1000);
    if (now - lastSent >= 100 || (keys !== sentKeys && now - lastSent >= 35)) {
      upLast = Math.max(upLast, through(now + oneWay + noise()));
      uplink.push({ at: upLast, keys });
      lastSent = now;
      sentKeys = keys;
    }
    while ((tick + 1) * 33 <= now) {
      tick++;
      while (uplink.length && uplink[0].at <= tick * 33) {
        serverKeys = uplink.shift()!.keys;
        lastKeysAt = tick * 33;
      }
      stepCar(server, tick * 33 - lastKeysAt <= 400 ? serverKeys : 0, simStep, post);
      if (tick % 2 === 0) {
        downLast = Math.max(downLast, through(tick * 33 + oneWay + noise()));
        downlink.push({ at: downLast, state: { ...server }, time: tick * 33 });
      }
    }
    while (downlink.length && downlink[0].at <= now) {
      const { state, time } = downlink.shift()!;
      local.reconcile(state, time);
      lastSnapshot = now;
    }
    local.advance(1 / 60, keys, pageCollision);
    local.pose(pose);
    const jump = Math.hypot(pose.x - previous.x, pose.z - previous.z);
    // A frame moves at most |speed| / 60 (≤ 0.52) on its own.
    const excess = jump - Math.abs(previous.speed) / 60;
    if (excess > 1) bigJumps++;
    if (excess > biggestJump) {
      biggestJump = excess;
      trace.push(`t=${(now / 1000).toFixed(2)} x=${pose.x.toFixed(2)} jump=${jump.toFixed(2)}`);
    }
    previous = { ...pose };
  }
  return { biggestJump, bigJumps, pose, server, trace };
}

/** Into the post, push against it, back out, then stand. */
const ramAndReverse = (t: number) => (t < 1.6 ? DriveKey.Forward : t < 2.6 ? DriveKey.Reverse : 0);

describe('city driving over a slow link', () => {
  for (const [oneWay, jitter] of [
    [40, 10],
    [150, 60],
    [300, 150],
  ]) {
    it(`backs away from a post without being pulled back to it (${oneWay}±${jitter} ms)`, () => {
      for (let seed = 1; seed <= 5; seed++) {
        const run = drive(ramAndReverse, { oneWay, jitter, seed });
        expect(run.biggestJump, run.trace.join('\n')).toBeLessThan(0.3);
        // It ends where the server has it.
        expect(Math.abs(run.pose.x - run.server.x)).toBeLessThan(0.3);
      }
    });
  }

  it('puts the car where the server stopped it, once, when only the server hit a barrier', () => {
    for (const [oneWay, jitter] of [
      [40, 10],
      [150, 60],
    ]) {
      const run = drive(t => (t < 3 ? DriveKey.Forward : 0), { oneWay, jitter, serverOnly: true });
      // The server's car stands at the barrier; the page's ends there too, after one correction.
      expect(run.server.x).toBeLessThan(19);
      expect(Math.hypot(run.pose.x - run.server.x, run.pose.z - run.server.z)).toBeLessThan(0.3);
      expect(run.bigJumps, run.trace.join('\n')).toBeLessThanOrEqual(1);
    }
  });

  it('rides out a stalled link without a big jump while the keys stay the same', () => {
    const run = drive(
      t => (t < 4 ? DriveKey.Forward | (t > 0.5 && t < 0.9 ? DriveKey.Left : 0) : 0),
      { oneWay: 150, jitter: 40, stall: [1500, 2100] }
    );
    expect(run.biggestJump, run.trace.join('\n')).toBeLessThan(1);
    expect(Math.hypot(run.pose.x - run.server.x, run.pose.z - run.server.z)).toBeLessThan(0.3);
  });

  it('corrects once when a key let go during a stall reached the server late', () => {
    // The server keeps steering until the release gets through: a real difference.
    const run = drive(
      t => (t < 4 ? DriveKey.Forward | (t > 1 && t < 1.4 ? DriveKey.Left : 0) : 0),
      { oneWay: 150, jitter: 40, stall: [1500, 2100] }
    );
    expect(run.bigJumps, run.trace.join('\n')).toBeLessThanOrEqual(1);
    expect(Math.hypot(run.pose.x - run.server.x, run.pose.z - run.server.z)).toBeLessThan(0.3);
  });

  it('grazes a post smoothly', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const run = drive(
        t => (t < 3 ? DriveKey.Forward | (t > 0.4 && t < 0.5 ? DriveKey.Left : 0) : 0),
        {
          oneWay: 150,
          jitter: 60,
          seed,
        }
      );
      expect(run.biggestJump, run.trace.join('\n')).toBeLessThan(0.3);
    }
  });
});

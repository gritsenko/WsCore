import { describe, expect, it } from 'vitest';
import {
  LiveSocket,
  liveDataKind,
  liveFrameKind,
  liveHandshake,
  liveKeyBytes,
  liveMaxInputBytes,
  liveMaxNameBytes,
  playerKey,
  type LiveSocketLike,
} from './LiveSocket';

class FakeSocket implements LiveSocketLike {
  binaryType = 'blob';
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: number[][] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: Uint8Array): void {
    this.sent.push([...data]);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  drop(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
  receive(...bytes: number[]): void {
    this.onmessage?.({ data: new Uint8Array(bytes).buffer });
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const timers: { callback: () => void; ms: number }[] = [];
  const log: string[] = [];
  const key = new Uint8Array(liveKeyBytes).fill(7);
  const live = new LiveSocket({
    url: 'wss://example/live/game',
    key,
    name: 'Ann',
    onOpen: () => log.push('open'),
    onClose: () => log.push('close'),
    onData: bytes => log.push(`data ${[...bytes]}`),
    onFrame: bytes => log.push(`frame ${[...bytes]}`),
    createSocket: url => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    setTimer: (callback, ms) => {
      const timer = { callback, ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: timer => timers.splice(timers.indexOf(timer as (typeof timers)[0]), 1),
  });
  return { live, sockets, timers, log, key };
}

describe('LiveSocket', () => {
  it('introduces itself first, then sends and receives the two kinds of message', () => {
    const { live, sockets, log, key } = setup();
    expect(sockets[0].url).toBe('wss://example/live/game');
    expect(sockets[0].binaryType).toBe('arraybuffer');
    expect(live.send(new Uint8Array([1]))).toBe(false); // not open yet

    sockets[0].open();
    expect(sockets[0].sent[0]).toEqual([...liveHandshake(key, 'Ann')]);
    expect(log).toEqual(['open']);
    expect(live.send(new Uint8Array([5, 6]))).toBe(true);
    expect(live.send(new Uint8Array(liveMaxInputBytes + 1))).toBe(false);
    expect(live.send(new Uint8Array())).toBe(false);
    expect(sockets[0].sent.slice(1)).toEqual([[5, 6]]);

    sockets[0].receive(liveDataKind, 1, 2);
    sockets[0].receive(liveFrameKind, 3);
    sockets[0].receive(9, 9); // unknown kind
    sockets[0].receive(liveDataKind); // empty
    expect(log).toEqual(['open', 'data 1,2', 'frame 3']);
  });

  it('reconnects with a growing pause, introduces itself again and resets the pause once open', () => {
    const { sockets, timers, log } = setup();
    sockets[0].open();
    sockets[0].drop();
    expect(log).toEqual(['open', 'close']);
    expect(timers.map(t => t.ms)).toEqual([500]);

    timers.shift()!.callback();
    sockets[1].drop(); // refused
    timers.shift()!.callback();
    sockets[2].drop();
    expect(timers.map(t => t.ms)).toEqual([2000]);
    timers.shift()!.callback();
    sockets[3].open();
    expect(sockets[3].sent).toHaveLength(1); // the handshake again
    expect(log.filter(l => l === 'open')).toHaveLength(2);

    sockets[3].drop();
    expect(timers.map(t => t.ms)).toEqual([500]);
  });

  it('caps the pause and stops for good when closed', () => {
    const { live, sockets, timers } = setup();
    for (let i = 0; i < 8; i++) {
      sockets[sockets.length - 1].drop();
      timers.shift()!.callback();
    }
    sockets[sockets.length - 1].drop();
    expect(timers[0].ms).toBe(8000);

    live.close();
    expect(timers).toHaveLength(0); // no more retries
  });

  it('ignores a socket it already let go of', () => {
    const { live, sockets, log } = setup();
    live.close();
    expect(sockets[0].closed).toBe(true);
    sockets[0].open();
    sockets[0].receive(liveDataKind, 1);
    expect(log).toEqual([]);
  });
});

describe('liveHandshake', () => {
  it('is the kind, the key and the name in UTF-8, cut to whole characters', () => {
    const key = new Uint8Array(liveKeyBytes).map((_, i) => i);
    const bytes = liveHandshake(key, 'Пилот');
    expect(bytes[0]).toBe(0);
    expect([...bytes.subarray(1, 17)]).toEqual([...key]);
    expect(new TextDecoder().decode(bytes.subarray(17))).toBe('Пилот');

    const long = liveHandshake(key, 'Я'.repeat(30)); // 60 bytes
    expect(long.length - 17).toBeLessThanOrEqual(liveMaxNameBytes);
    expect(new TextDecoder('utf-8', { fatal: true }).decode(long.subarray(17))).toBe(
      'Я'.repeat(24)
    );
    expect(() => liveHandshake(new Uint8Array(3), 'x')).toThrow();
  });
});

describe('playerKey', () => {
  it('is made once and kept; storage that refuses gives a key per page', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const first = playerKey(storage);
    expect(first).toHaveLength(liveKeyBytes);
    expect([...playerKey(storage)]).toEqual([...first]);

    store.set('live.playerKey', 'garbage!');
    expect(playerKey(storage)).toHaveLength(liveKeyBytes);

    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(playerKey(refusing)).toHaveLength(liveKeyBytes);
    expect(playerKey(null)).toHaveLength(liveKeyBytes);
  });
});

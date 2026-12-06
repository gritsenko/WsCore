import { describe, expect, it } from 'vitest';
import { liveInputBytes, liveMaxInputBytes } from './LiveBridge';
import { GameInputRequest } from '../network/protocol/GameInputRequest';
import { GameFrameEvent } from '../network/protocol/GameFrameEvent';

describe('liveInputBytes', () => {
  it('takes an ArrayBuffer or a Uint8Array of 1..512 bytes, as a copy', () => {
    const source = new Uint8Array([1, 2, 3]);
    const bytes = liveInputBytes(source.buffer)!;
    expect([...bytes]).toEqual([1, 2, 3]);
    source[0] = 9;
    expect(bytes[0]).toBe(1);
    expect([...liveInputBytes(new Uint8Array([4]))!]).toEqual([4]);
    expect(liveInputBytes(new ArrayBuffer(liveMaxInputBytes))).not.toBeNull();
  });

  it('refuses anything else', () => {
    expect(liveInputBytes(new ArrayBuffer(0))).toBeNull();
    expect(liveInputBytes(new ArrayBuffer(liveMaxInputBytes + 1))).toBeNull();
    expect(liveInputBytes([1, 2])).toBeNull();
    expect(liveInputBytes('abc')).toBeNull();
    expect(liveInputBytes(null)).toBeNull();
    expect(liveInputBytes(new Uint16Array([1]))).toBeNull();
  });
});

describe('live channel messages', () => {
  it('match the server bytes', () => {
    const request = new GameInputRequest();
    request.gameId = 'g1';
    request.data = new Uint8Array([7, 8]);

    const bytes = GameInputRequest.serialize(request);
    const back = GameInputRequest.deserialize(bytes.slice().buffer)!;
    expect(back.gameId).toBe('g1');
    expect([...back.data!]).toEqual([7, 8]);

    const frame = new GameFrameEvent();
    frame.gameId = 'g1';
    frame.data = new Uint8Array([1, 2, 3]);
    const f = GameFrameEvent.deserialize(GameFrameEvent.serialize(frame).slice().buffer)!;
    expect([...f.data!]).toEqual([1, 2, 3]);
  });
});

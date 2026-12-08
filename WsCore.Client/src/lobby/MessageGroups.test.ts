import { describe, expect, it } from 'vitest';
import { continuesGroup, GROUP_WINDOW_MS } from './MessageGroups';

const at = (h: number, m: number, s = 0) => new Date(2026, 11, 8, h, m, s).getTime();
const msg = (userId: number, sentAtMs: number, name = `u${userId}`) => ({ userId, name, sentAtMs });

describe('continuesGroup', () => {
  it('the same author soon after continues the group', () => {
    expect(continuesGroup(msg(1, at(10, 40)), msg(1, at(10, 41)))).toBe(true);
    expect(continuesGroup(msg(1, at(10, 40)), msg(1, at(10, 40) + GROUP_WINDOW_MS))).toBe(true);
  });

  it('nothing before, another author, a rename or a long pause starts a new group', () => {
    expect(continuesGroup(null, msg(1, at(10, 40)))).toBe(false);
    expect(continuesGroup(msg(1, at(10, 40)), msg(2, at(10, 40)))).toBe(false);
    expect(continuesGroup(msg(1, at(10, 40), 'a'), msg(1, at(10, 40), 'b'))).toBe(false);
    expect(continuesGroup(msg(1, at(10, 40)), msg(1, at(10, 40) + GROUP_WINDOW_MS + 1))).toBe(
      false
    );
  });

  it('anonymous authors are told apart by name', () => {
    expect(continuesGroup(msg(0, at(10, 40), 'Bot'), msg(0, at(10, 41), 'Bot'))).toBe(true);
    expect(continuesGroup(msg(0, at(10, 40), 'Bot'), msg(0, at(10, 41), 'Other'))).toBe(false);
  });

  it('not out of order, not across midnight', () => {
    expect(continuesGroup(msg(1, at(10, 41)), msg(1, at(10, 40)))).toBe(false);
    expect(continuesGroup(msg(1, at(23, 59)), msg(1, at(23, 59) + 2 * 60 * 1000))).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { isCityAction } from './GameHost';

describe('isCityAction', () => {
  it('lets through only known actions with a byte argument', () => {
    expect(isCityAction({ action: 1, arg: 2 })).toBe(true);
    expect(isCityAction({ action: 4, arg: 0 })).toBe(true);
    expect(isCityAction({ action: 0, arg: 0 })).toBe(false);
    expect(isCityAction({ action: 5, arg: 0 })).toBe(false);
    expect(isCityAction({ action: 1, arg: 256 })).toBe(false);
    expect(isCityAction({ action: 1, arg: -1 })).toBe(false);
    expect(isCityAction({ action: 1.5, arg: 0 })).toBe(false);
    expect(isCityAction({ action: '1', arg: 0 })).toBe(false);
    expect(isCityAction(null)).toBe(false);
    expect(isCityAction(3)).toBe(false);
  });
});

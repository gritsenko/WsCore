import { describe, it, expect } from 'vitest';
import { clicks, countOf, plays } from './PortalUI';

describe('plays', () => {
  it('words the count in Russian', () => {
    expect(plays(1)).toBe('1 партия');
    expect(plays(3)).toBe('3 партии');
    expect(plays(5)).toBe('5 партий');
    expect(plays(11)).toBe('11 партий');
    expect(plays(22)).toBe('22 партии');
    expect(plays(112)).toBe('112 партий');
    expect(plays(121)).toBe('121 партия');
    expect(plays(1000)).toBe('1 тыс. партий');
    expect(plays(1250)).toBe('1,3 тыс. партий');
    expect(plays(2_400_000)).toBe('2,4 млн партий');
  });
});

describe('countOf', () => {
  it('declines the noun', () => {
    expect(countOf(1, 'игрок', 'игрока', 'игроков')).toBe('1 игрок');
    expect(countOf(3, 'игрок', 'игрока', 'игроков')).toBe('3 игрока');
    expect(countOf(14, 'игрок', 'игрока', 'игроков')).toBe('14 игроков');
  });
});

describe('clicks', () => {
  it("words a link game's clicks", () => {
    expect(clicks(1)).toBe('1 переход');
    expect(clicks(3)).toBe('3 перехода');
    expect(clicks(12)).toBe('12 переходов');
    expect(clicks(1250)).toBe('1,3 тыс. переходов');
  });
});

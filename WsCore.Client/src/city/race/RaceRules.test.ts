import { describe, expect, it } from 'vitest';
import { armorOffer, prizeFor, raceTime, startLight, weaponOffers } from './RaceRules';
import { raceRules } from './Track';

describe('race rules on the page', () => {
  it('offers the weapons from what the player has', () => {
    const [gun, rockets, mines] = weaponOffers({ weapons: 1, ammo: [100, 0, 0] });
    expect(gun).toMatchObject({
      owned: true,
      forRace: raceRules.weapons[0].free + 100,
      canStore: true,
    });
    expect(rockets).toMatchObject({ owned: false, price: 600, forRace: 0, canStore: false });
    expect(mines.owned).toBe(false);
    const full = weaponOffers({ weapons: 7, ammo: [raceRules.weapons[0].max, 3, 1] });
    expect(full[0]).toMatchObject({ forRace: raceRules.weapons[0].max, canStore: false });
    expect(full[1]).toMatchObject({ owned: true, forRace: 3, canStore: true });
  });

  it('offers armour level by level', () => {
    expect(armorOffer({ armor: 0 })).toMatchObject({ level: 0, nextPrice: 300, nextHp: 25 });
    expect(armorOffer({ armor: 3 })).toMatchObject({ level: 3, top: 3, nextPrice: null });
  });

  it('formats times, the start lights and prizes', () => {
    expect(raceTime(83.46)).toBe('1:23.4');
    expect(raceTime(-1)).toBe('—');
    expect(startLight(2.4, 0)).toBe('3');
    expect(startLight(0.2, 0)).toBe('1');
    expect(startLight(0, 0.3)).toBe('Старт!');
    expect(startLight(0, 2)).toBeNull();
    expect(prizeFor(0, 2)).toBe(raceRules.rewards[0] + 2 * raceRules.killReward);
    expect(prizeFor(20, 0)).toBe(raceRules.rewards[raceRules.rewards.length - 1]);
  });
});

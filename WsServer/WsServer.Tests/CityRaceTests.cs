using WsServer.Games;

namespace WsServer.Tests;

/// <summary>
/// The stadium's races without sockets: the track, laps by checkpoints, the weapons, the
/// bonuses, respawns, prizes, the bots, the lobby and the shop.
/// </summary>
public class CityRaceTests
{
    private const float Dt = 0.033f;
    private static readonly RaceTrack Track = RaceTrack.Default;
    private static readonly RaceRules Rules = RaceRules.Default;

    private static CityProfile Rich(int money = 10_000) => new() { Money = money };

    /// <summary>A race of players only (no bots), started and past the countdown.</summary>
    private static (CityRace Race, Racer[] Racers) Duel(int players = 2, Action<CityProfile>? equip = null)
    {
        var race = new CityRace(1, 5, Rules with { Capacity = players });
        for (var i = 0; i < players; i++)
        {
            var profile = Rich();
            equip?.Invoke(profile);
            Assert.True(race.Join((uint)(i + 1), $"P{i}", profile, (byte)i));
        }
        // Players only: the grid fills from the capacity, so no bots join.
        for (var t = 0; t < 1000 && race.Phase != RacePhase.Racing; t++)
            race.Tick(Dt);
        Assert.Equal(RacePhase.Racing, race.Phase);
        Assert.All(race.Racers, r => Assert.False(r.IsBot));
        return (race, race.Racers.ToArray());
    }

    private static void Put(Racer racer, float s, float side = 0)
    {
        var (x, z, heading, index) = Track.At(s);
        var (sin, cos) = MathF.SinCos(heading);
        racer.X = x + cos * side;
        racer.Z = z + sin * side;
        racer.Heading = heading;
        racer.Speed = racer.Slip = 0;
        racer.Index = index;
        racer.S = Track.Locate(racer.X, racer.Z, index).S;
    }

    [Fact]
    public void The_track_has_walls_at_its_half_width_and_measures_the_way_round()
    {
        Assert.InRange(Track.Length, 500, 800);
        for (var s = 0f; s < Track.Length; s += 37)
        {
            var (x, z, heading, index) = Track.At(s);
            var (sin, cos) = MathF.SinCos(heading);
            Assert.True(Track.Depth(x, z, index) < 0, $"the middle at {s} is free");
            // Right and left, a car whose side is past the wall is in it.
            Assert.True(Track.Depth(x + cos * Track.HalfWidth, z + sin * Track.HalfWidth, index) > 0);
            Assert.True(Track.Depth(x - cos * Track.HalfWidth, z - sin * Track.HalfWidth) > 0);
            // A point on the line is found where it is, with the hint or without.
            Assert.Equal(s, Track.Locate(x, z).S, 0.05f);
            Assert.Equal(s, Track.Locate(x, z, index).S, 0.05f);
        }
        Assert.Equal(Track.Length - 10, Track.Ahead(5, -5) + Track.Length, 0.01f);
        Assert.Equal(-10, Track.Ahead(5, Track.Length - 5), 0.01f);
        // The grid is on the track, behind the line, every slot clear of the others.
        Assert.Equal(8, Track.Grid.Count);
        foreach (var (x, z, _) in Track.Grid)
        {
            Assert.True(Track.Depth(x, z) < 0);
            Assert.True(Track.Locate(x, z).S > Track.Length / 2, "behind the line");
            Assert.All(Track.Grid.Where(g => g != (x, z, g.Heading)),
                g => Assert.True(MathF.Sqrt((g.X - x) * (g.X - x) + (g.Z - z) * (g.Z - z)) > 2 * CityMap.CarRadius));
        }
        Assert.All(Track.Bonuses, b => Assert.True(Track.Depth(b.X, b.Z) < 0));
    }

    [Fact]
    public void The_track_measures_the_same_as_the_page()
    {
        // The same numbers as race/Track.test.ts.
        Assert.Equal(618.862f, Track.Length, 0.01f);
        var (x, z, heading, index) = Track.At(100);
        Assert.Equal((69.2242f, -54.402f, 1.78676f, 49), (MathF.Round(x, 4), MathF.Round(z, 3), MathF.Round(heading, 5), index));
        var place = Track.Locate(10, -50);
        Assert.Equal(20, place.Index);
        Assert.Equal(40.7115f, place.S, 0.001f);
        Assert.Equal(11.6431f, place.Distance, 0.001f);
        Assert.Equal(0.85144f, Track.Depth(-30, -70), 0.0005f);
    }

    [Fact]
    public void A_lap_counts_only_through_every_checkpoint_in_order()
    {
        var (race, racers) = Duel(1);
        var me = racers[0];
        Assert.Equal(0, me.Lap);
        // Over the line: the first lap begins.
        Put(me, Track.Length - 3);
        me.Keys = 1;
        for (var i = 0; i < 20; i++)
            race.Tick(Dt);
        Assert.Equal((1, 1), (me.Lap, me.NextCheckpoint));
        // Jumping to just before the line (round the checkpoints) and over it gains nothing.
        Put(me, Track.Length - 3);
        for (var i = 0; i < 20; i++)
            race.Tick(Dt);
        Assert.Equal(1, me.Lap);
        // Through every checkpoint in order, then over the line: lap 2.
        foreach (var checkpoint in Track.Checkpoints.Skip(1))
        {
            Put(me, checkpoint - 3);
            for (var i = 0; i < 20; i++)
                race.Tick(Dt);
        }
        Assert.Equal(0, me.NextCheckpoint);
        Put(me, Track.Length - 3);
        for (var i = 0; i < 20; i++)
            race.Tick(Dt);
        Assert.Equal(2, me.Lap);
        // Going the wrong way gains nothing either.
        Put(me, 20);
        me.Heading += MathF.PI;
        var before = race.Distance(me);
        for (var i = 0; i < 60; i++)
            race.Tick(Dt);
        Assert.True(race.Distance(me) < before);
        Assert.Equal(2, me.Lap);
    }

    [Fact]
    public void The_gun_hurts_the_car_ahead_and_a_kill_respawns_it_shielded_at_the_last_checkpoint()
    {
        var (race, racers) = Duel();
        var (shooter, target) = (racers[0], racers[1]);
        Put(shooter, 100);
        Put(target, 112);
        shooter.Keys = CityRace.KeyGun;
        var ammo = shooter.Ammo[RaceRules.Gun];
        for (var i = 0; i < 10; i++)
            race.Tick(Dt);
        Assert.True(target.Hp < target.MaxHp, $"hp {target.Hp}");
        Assert.True(shooter.Ammo[RaceRules.Gun] < ammo);
        // One round every interval (0.33 s at 0.12: three).
        Assert.InRange(ammo - shooter.Ammo[RaceRules.Gun], 2, 4);

        // Shot to pieces: down for the respawn time, the kill credited.
        target.Hp = 1;
        for (var i = 0; i < 10 && target.Driving; i++)
            race.Tick(Dt);
        Assert.False(target.Driving);
        Assert.Equal(1, shooter.Kills);
        shooter.Keys = 0;
        for (var i = 0; i < (int)(Rules.RespawnSeconds / Dt) + 2; i++)
            race.Tick(Dt);
        Assert.True(target.Driving);
        Assert.Equal(target.MaxHp, target.Hp);
        Assert.True(target.Shield > 0);
        // At the last checkpoint passed (none yet: just short of the line), on the track.
        Assert.True(Track.Depth(target.X, target.Z) < 0);
        Assert.True(Track.Ahead(Track.Locate(target.X, target.Z).S, 0) is > 0 and < 12);
        // Shielded: the gun does nothing.
        var hp = target.Hp;
        race.Hurt(target, 10, shooter);
        Assert.Equal(hp, target.Hp);
    }

    [Fact]
    public void A_rocket_homes_onto_the_car_ahead_and_a_mine_blows_up_under_the_one_behind()
    {
        var (race, racers) = Duel(2, p =>
        {
            p.Weapons = 7;
            p.Ammo[RaceRules.Rockets] = 3;
            p.Ammo[RaceRules.Mines] = 3;
        });
        var (a, b) = (racers[0], racers[1]);
        Assert.Equal(3, a.Ammo[RaceRules.Rockets]);
        // B is ahead and off to the side: the rocket turns onto it.
        Put(a, 60);
        Put(b, 90, 4);
        a.Keys = CityRace.KeyRocket;
        race.Tick(Dt);
        a.Keys = 0;
        Assert.Single(race.Shots);
        for (var i = 0; i < 60 && race.Shots.Count > 0; i++)
            race.Tick(Dt);
        Assert.Empty(race.Shots);
        Assert.True(b.MaxHp - b.Hp >= Rules.Weapons[RaceRules.Rockets].Damage * 0.5f, $"hp {b.Hp}");
        Assert.Equal(2, a.Ammo[RaceRules.Rockets]);

        // B drops a mine; A drives into it once it is armed.
        Put(b, 200);
        Put(a, 170);
        b.Keys = CityRace.KeyMine;
        race.Tick(Dt);
        b.Keys = 0;
        var mine = Assert.Single(race.Mines);
        Assert.False(mine.Armed);
        var hp = a.Hp;
        Put(a, Track.Locate(mine.X, mine.Z).S - 6);
        a.Keys = 1;
        for (var i = 0; i < 90 && race.Mines.Count > 0; i++)
            race.Tick(Dt);
        Assert.Empty(race.Mines);
        Assert.True(a.Hp < hp, $"hp {a.Hp}");
    }

    [Fact]
    public void A_shot_into_the_wall_stops_there()
    {
        var (race, racers) = Duel();
        var a = racers[0];
        Put(a, 50);
        a.Heading += MathF.PI / 2; // facing the wall
        racers[1].X = 1000; // far away
        a.Keys = CityRace.KeyGun;
        race.Tick(Dt);
        a.Keys = 0;
        Assert.Single(race.Shots);
        for (var i = 0; i < 5; i++)
            race.Tick(Dt);
        Assert.Empty(race.Shots);
    }

    [Fact]
    public void Bonuses_repair_refill_boost_and_shield_and_come_back_later()
    {
        var (race, racers) = Duel(1);
        var me = racers[0];
        var bonuses = Track.Bonuses;
        int Of(byte kind) => Enumerable.Range(0, bonuses.Count).First(i => bonuses[i].Kind == kind);

        void Drive(int index)
        {
            me.X = bonuses[index].X;
            me.Z = bonuses[index].Z;
            me.Index = Track.Locate(me.X, me.Z).Index;
            race.Tick(Dt);
        }

        me.Hp = 10;
        Drive(Of(CityRace.BonusRepair));
        Assert.Equal(10 + Rules.Bonus.Repair, me.Hp, 0.01f);
        Assert.True(race.BonusLeft[Of(CityRace.BonusRepair)] > 0);
        var gun = me.Ammo[RaceRules.Gun];
        Drive(Of(CityRace.BonusAmmo));
        Assert.Equal(gun + Rules.Bonus.Gun, me.Ammo[RaceRules.Gun]);
        Drive(Of(CityRace.BonusNitro));
        Assert.True(me.Nitro > 0);
        Drive(Of(CityRace.BonusShield));
        Assert.True(me.Shield > 0);
        Put(me, Track.Length / 2);
        for (var i = 0; i < (int)(Rules.Bonus.Respawn / Dt) + 2; i++)
            race.Tick(Dt);
        Assert.All(race.BonusLeft, left => Assert.Equal(0, left));
    }

    [Fact]
    public void Nitro_makes_the_car_faster()
    {
        var (race, racers) = Duel(2);
        var (a, b) = (racers[0], racers[1]);
        Put(a, 0, -4);
        Put(b, 0, 4);
        a.Keys = b.Keys = 1;
        a.Nitro = 3;
        for (var i = 0; i < 40; i++)
            race.Tick(Dt);
        Assert.True(a.Speed > b.Speed + 3, $"{a.Speed} vs {b.Speed}");
    }

    [Fact]
    public void The_winner_is_paid_the_most_and_ammo_left_over_goes_back_to_the_store()
    {
        var profiles = new List<CityProfile>();
        var (race, racers) = Duel(2, p =>
        {
            p.Ammo[RaceRules.Gun] = 100;
            profiles.Add(p);
        });
        var (winner, second) = (racers[0], racers[1]);
        Assert.Equal(0, profiles[0].Ammo[RaceRules.Gun]); // taken for the race
        Assert.Equal(Rules.Weapons[0].Free + 100, winner.Ammo[RaceRules.Gun]);
        winner.Kills = 2;
        winner.Ammo[RaceRules.Gun] = Rules.Weapons[0].Free + 30;

        // The last lap, a step before the line.
        winner.Lap = Rules.Laps;
        winner.NextCheckpoint = 0;
        Put(winner, Track.Length - 2);
        winner.Keys = 1;
        for (var i = 0; i < 20 && !winner.Finished; i++)
            race.Tick(Dt);
        Assert.True(winner.Finished);
        Assert.Equal(RacePhase.Racing, race.Phase); // the other still has the grace time
        second.Lap = Rules.Laps;
        second.NextCheckpoint = 0;
        Put(second, Track.Length - 2);
        second.Keys = 1;
        for (var i = 0; i < 20 && race.Phase == RacePhase.Racing; i++)
            race.Tick(Dt);
        Assert.Equal(RacePhase.Results, race.Phase);

        Assert.Equal((0, 1), (winner.Place, second.Place));
        Assert.Equal(Rules.Rewards[0] + 2 * Rules.KillReward, winner.Prize);
        Assert.Equal(10_000 + winner.Prize, profiles[0].Money);
        Assert.Equal((1, 1), (profiles[0].Races, profiles[0].RaceWins));
        Assert.Equal((1, 0), (profiles[1].Races, profiles[1].RaceWins));
        Assert.Equal(30, profiles[0].Ammo[RaceRules.Gun]);
        Assert.True(Rules.Rewards[0] > 300, "a win pays more than an order");

        for (var i = 0; i < (int)(Rules.ResultsSeconds / Dt) + 2; i++)
            race.Tick(Dt);
        Assert.Equal(RacePhase.Over, race.Phase);
    }

    [Fact]
    public void A_player_who_leaves_gets_the_ammo_back_and_no_prize_and_a_bot_drives_on()
    {
        var profiles = new List<CityProfile>();
        var (race, racers) = Duel(2, p =>
        {
            p.Ammo[RaceRules.Gun] = 50;
            profiles.Add(p);
        });
        race.Leave(racers[0].Id);
        Assert.True(racers[0].Left);
        Assert.NotNull(racers[0].Brain);
        Assert.Equal(50, profiles[0].Ammo[RaceRules.Gun]);
        Assert.Equal(1, race.Humans);
        // The last player gone: the race is over.
        race.Leave(racers[1].Id);
        Assert.Equal(RacePhase.Over, race.Phase);
        Assert.Equal(50, profiles[1].Ammo[RaceRules.Gun]);
        Assert.Equal(10_000, profiles[0].Money);
    }

    [Fact]
    public void Bots_race_the_whole_distance_without_getting_stuck_in_the_walls()
    {
        // One player driven by a bot's brain, seven bots: everyone should get round.
        var race = new CityRace(1, 11);
        var profile = Rich();
        Assert.True(race.Join(1, "P", profile, 0));
        Assert.True(race.StartNow(1));
        var me = race.Find(1)!;
        var brain = new RaceBrain(3);
        Assert.Equal(8, race.Racers.Count);
        var deepest = 0f;
        var ticks = 0;
        while (race.Phase is RacePhase.Countdown or RacePhase.Racing && ticks++ < 20_000)
        {
            if (race.Phase == RacePhase.Racing)
                race.SetKeys(1, brain.Think(me, race, Dt));
            race.Tick(Dt);
            foreach (var racer in race.Racers)
                if (racer.Driving)
                    deepest = MathF.Max(deepest, CityPhysics.BodyDepth((x, z) => Track.Depth(x, z), racer.X, racer.Z, racer.Heading));
        }
        Assert.Equal(RacePhase.Results, race.Phase);
        // The race ends when its player is in: by then every bot is well round the distance.
        var report = string.Join(", ", race.Racers.Select(r => $"{r.Name} {race.Distance(r) / Track.Length:F2} k{r.Kills}"));
        Assert.All(race.Racers, r => Assert.True(race.Distance(r) > (Rules.Laps - 1.2f) * Track.Length, report));
        var winner = race.Racers.Single(r => r.Place == 0);
        // About 4 laps of ~620 at ~25 a second, fights included.
        Assert.InRange(winner.FinishSeconds, 60, 200);
        Assert.True(deepest < 0.3f, $"a car went {deepest} into a wall");
        Assert.True(race.Racers.Sum(r => r.Kills) > 0, "nobody fought");
    }

    [Fact]
    public void Players_who_come_before_the_start_race_together_and_later_ones_wait_for_the_next()
    {
        var stadium = new CityStadium(1);
        var ann = stadium.Enter(1, "Ann", Rich(), 0)!;
        var bob = stadium.Enter(2, "Bob", Rich(), 1)!;
        Assert.Same(ann, bob);
        Assert.Equal(2, ann.Humans);
        // Not alone: no early start.
        Assert.False(ann.StartNow(1));
        for (var i = 0; i < (int)(Rules.GatherSeconds / Dt) + 2; i++)
            stadium.Tick(Dt);
        Assert.Equal(RacePhase.Countdown, ann.Phase);
        Assert.Equal(Rules.Capacity, ann.Racers.Count);
        // A third comes too late: a new race gathers.
        var cid = stadium.Enter(3, "Cid", Rich(), 2)!;
        Assert.NotSame(ann, cid);
        Assert.Equal(RacePhase.Gathering, cid.Phase);
        Assert.True(cid.StartNow(3));
        // Leaving the lobby / the race: back to the city.
        Assert.True(stadium.Leave(1));
        Assert.Null(stadium.RaceOf(1));
        Assert.Same(ann, stadium.RaceOf(2));
        // A race whose players all left is over; whoever was in it is released.
        stadium.Leave(2);
        stadium.Tick(Dt);
        Assert.DoesNotContain(ann, stadium.Races);
    }

    [Fact]
    public void The_shop_sells_weapons_armour_in_order_and_ammo_up_to_the_store()
    {
        var stadium = new CityStadium(1);
        var p = Rich(900);
        Assert.Equal(0, stadium.Buy(p, CityAction.BuyArmor, 3).Kind); // not the next level: nothing
        Assert.Equal(CityNotice.ArmorBought, stadium.Buy(p, CityAction.BuyArmor, 1).Kind);
        Assert.Equal((byte)1, p.Armor);
        Assert.Equal(900 - Rules.Armor[1].Price, p.Money);
        Assert.Equal(CityNotice.NotEnoughMoney, stadium.Buy(p, CityAction.BuyArmor, 2).Kind);
        // Ammo only for a weapon owned.
        Assert.Equal(0, stadium.Buy(p, CityAction.BuyAmmo, RaceRules.Rockets).Kind);
        Assert.Equal(CityNotice.WeaponBought, stadium.Buy(Rich(), CityAction.BuyWeapon, RaceRules.Mines).Kind);
        var gunner = Rich(100_000);
        var guard = 0;
        while (stadium.Buy(gunner, CityAction.BuyAmmo, RaceRules.Gun).Kind == CityNotice.AmmoBought && guard++ < 100) { }
        Assert.Equal(Rules.Weapons[0].Max - Rules.Weapons[0].Free, gunner.Ammo[RaceRules.Gun]);
        Assert.Equal(CityNotice.AmmoFull, stadium.Buy(gunner, CityAction.BuyAmmo, RaceRules.Gun).Kind);
        // A bought weapon is the racer's in the next race, with armour's health.
        var rich = Rich();
        stadium.Buy(rich, CityAction.BuyWeapon, RaceRules.Rockets);
        stadium.Buy(rich, CityAction.BuyArmor, 1);
        var race = stadium.Enter(9, "R", rich, 0)!;
        race.StartNow(9);
        var racer = race.Find(9)!;
        Assert.Equal(Rules.Weapons[RaceRules.Rockets].Pack, racer.Ammo[RaceRules.Rockets]);
        Assert.Equal(Rules.MaxHp(1, CityCars.Default[0].Durability), racer.MaxHp);
    }
}

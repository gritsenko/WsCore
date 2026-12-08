using WsServer.Games;

namespace WsServer.Tests;

/// <summary>Voxel City's bytes; the samples are the same in WsCore.Client/src/city/net/Wire.test.ts.</summary>
public class CityWireTests
{
    [Fact]
    public void Welcome_Notice_And_Profile_Have_The_Sample_Bytes()
    {
        Assert.Equal([1, 9, 0, 0, 0, CityWire.WatchNone], CityWire.Welcome(9, CityWire.WatchNone));
        Assert.Equal("0302CEFFFFFF81", Convert.ToHexString(CityWire.Notice(CityNotice.Delivered, -50, 0x81)));

        var profile = new CityProfile
        {
            Money = 1234, Owned = 3, Selected = 1, Deliveries = 7, Earned = 5000, Streak = 2,
            Weapons = 3, Armor = 1, Races = 4, RaceWins = 1,
        };
        profile.Damage[1] = 25;
        (profile.Ammo[0], profile.Ammo[1]) = (100, 2);
        var world = new CityWorld(1, traffic: 0, walkers: 0);
        var driver = world.Spawn(9, profile)!;
        driver.CooldownUntilMs = 15000;
        // 2 | money 1234 | owned 3 | selected 1 | 3 cars: 0, 25, 0 | 7 deliveries | earned 5000.0 |
        // streak 2 | cooldown 15000.0 | no order: id 0, kind 0, 0, 0, reward 0, 0.0, 0.0, quality 100 |
        // the stadium: weapons 3, armour 1, gun 100, rockets 2, mines 0, races 4, wins 1
        Assert.Equal(
            "02D204000003010300190007000000000000000088B3400200000000004CCD40" +
            "00000000000000000000000000000000000000000000000000000000000000000064" +
            "03016400020004000000" + "01000000",
            Convert.ToHexString(CityWire.Profile(profile, driver)));
    }

    [Fact]
    public void A_Frame_Has_The_Sample_Bytes()
    {
        var profile = new CityProfile { Owned = 3, Selected = 1 };
        profile.Damage[1] = 25;
        var world = new CityWorld(1, traffic: 1, walkers: 1);
        var driver = world.Spawn(9, profile)!;
        world.Tick(0); // the pool fills
        // Everything taken but one free order; the driver carries a passenger.
        var free = world.Orders.Free.ToList();
        foreach (var order in free.Skip(1))
            world.Orders.Take(order, 0, CityCars.Default[0]);
        driver.Order = free[1];
        free[1].Kind = CityOrder.Passenger;
        (free[0].Id, free[0].Kind, free[0].X, free[0].Z, free[0].Fare) = (5, CityOrder.Parcel, 12, -3, 42);
        (driver.Color, driver.X, driver.Z, driver.Heading, driver.Speed, driver.Slip) = (3, 1.5f, -2.25f, 0.5f, 4, -1.5f);
        var npc = world.Traffic.Cars[0];
        (npc.Id, npc.X, npc.Z, npc.Heading, npc.Speed, npc.Color, npc.Ghost) = (3, 10, -20, MathF.PI / 2, 6.5f, 2, true);
        var walker = world.Walkers.Walkers[0];
        (walker.Id, walker.X, walker.Z, walker.Heading, walker.State, walker.Look) = (4, 0.25f, 8, MathF.PI, 1, 200);

        // 1 | time 0.0 | 1 driver: id 9, colour 3, model 1, damage 25, cargo 1, 1.5, -2.25, 0.5, 4, slip -1.5, "Аня" |
        // 1 npc: id 3, 10, -20, heading 0x4000, 6.5, colour 2, ghost | 1 walker: id 4, 0.25, 8, 0x8000,
        // standing, look 200 | 1 order: id 5, parcel, 12, -3, reward 42
        Assert.Equal(
            "0100000000000000000109000000030119010000C03F000010C00000003F000080400000C0BF06D090D0BDD18F" +
            "010300000020410000A0C100400000D04002010104000000803E00000041008001C8" +
            "01050000000200004041000040C02A000000",
            Convert.ToHexString(CityWire.Frame(world, _ => "Аня")));
    }

    [Fact]
    public void A_Free_Passenger_Waits_At_The_Curb_As_A_Walker()
    {
        var world = new CityWorld(3, traffic: 0, walkers: 2);
        world.Spawn(1, new CityProfile());
        world.Tick(0.033f);
        var frame = CityWire.Frame(world, _ => "");
        var passengers = world.Orders.Free.Count(o => o.Kind == CityOrder.Passenger);
        Assert.True(passengers > 0);
        // header 9 | 1 driver (29 + name 0) | 0 traffic | walkers count
        Assert.Equal(2 + passengers, frame[9 + 1 + 29 + 1]);
    }

    /// <summary>A race of one player on the grid, a rocket and a mine just out (Wire.test.ts reads the same bytes).</summary>
    private static CityRace SampleRace()
    {
        var profile = new CityProfile { Weapons = 7, Armor = 1 };
        (profile.Ammo[1], profile.Ammo[2]) = (2, 1);
        var race = new CityRace(3, 1, RaceRules.Default with { Capacity = 1 });
        race.Join(9, "Аня", profile, 5);
        race.StartNow(9);
        while (race.Phase != RacePhase.Racing)
            race.Tick(0.5f);
        var racer = race.Racers[0];
        (racer.X, racer.Z, racer.Heading, racer.Speed, racer.Slip, racer.Index) = (-30, -62, 0, 0, 0, 0);
        racer.Keys = CityRace.KeyRocket | CityRace.KeyMine;
        race.Tick(0);
        racer.Keys = 0;
        (racer.Speed, racer.Slip, racer.Hp) = (12.5f, -2, racer.MaxHp / 2);
        return race;
    }

    [Fact]
    public void The_race_messages_have_the_sample_bytes()
    {
        var race = SampleRace();
        // 4 | race 3 | racing | 0 s | 4 laps | capacity 1 | 1 racer: id 9, flags 0, colour 5, model 0, "Аня"
        Assert.Equal("040300000002000000000401" + "010900000000050006D090D0BDD18F",
            Convert.ToHexString(CityWire.RaceState(race)));
        // 5 | hp, max hp | weapons 7 | gun 40, rockets 1, mines 0 | lap 0, place 0, of 1, kills 0 |
        // nitro 0, shield 0, down 0 | next checkpoint 1 | 0 s
        var self = Convert.ToHexString(CityWire.RaceSelf(race, race.Racers[0]));
        Assert.Equal("05", self[..2]);
        Assert.Equal("072800" + "0100" + "01000100" + "000000000000000000000000" + "01" + "00000000", self[18..]);
        Assert.Equal(SampleFrame, Convert.ToHexString(CityWire.RaceFrame(race)));
        Assert.Equal(SampleResults, Convert.ToHexString(CityWire.RaceResults(race)));
    }

    // 2 | time 3000.0 | racing | 0 s | 1 racer: id 9, colour 5, model 0, flags 0, hp 50 %, lap 1, place 0,
    // -30, -62, heading 0, speed 12.5, slip -2 | 1 shot: id 1, rocket, -30, -64.6, heading 0 |
    // 1 mine: id 2, -30, -59.4, not armed | 18 bonuses, all there
    private const string SampleFrame =
        "02000000000070A74002000000000109000000050000320100" + "0000F0C1000078C20000000000004841000000C0" +
        "010100010000F0C1333381C20000" + "0102000000F0C19A996DC200" + "12010101010101010101010101010101010101";
    // 6 | 1 racer: id 9, place 0, flags 0, did not finish (-1), kills 0, prize 0, "Аня"
    private const string SampleResults = "0601090000000000000080BF000000000006D090D0BDD18F";
}


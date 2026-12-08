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

        var profile = new CityProfile { Money = 1234, Owned = 3, Selected = 1, Deliveries = 7, Earned = 5000, Streak = 2 };
        profile.Damage[1] = 25;
        var world = new CityWorld(1, traffic: 0, walkers: 0);
        var driver = world.Spawn(9, profile)!;
        driver.CooldownUntilMs = 15000;
        // 2 | money 1234 | owned 3 | selected 1 | 3 cars: 0, 25, 0 | 7 deliveries | earned 5000.0 |
        // streak 2 | cooldown 15000.0 | no order: id 0, kind 0, 0, 0, reward 0, 0.0, 0.0, quality 100
        Assert.Equal(
            "02D204000003010300190007000000000000000088B3400200000000004CCD40" +
            "00000000000000000000000000000000000000000000000000000000000000000064",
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
}

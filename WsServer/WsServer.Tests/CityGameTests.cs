using System.Buffers.Binary;
using System.Text;
using WsServer.Games;
using WsServer.Games.Live;

namespace WsServer.Tests;

/// <summary>
/// Voxel City on the real server's live channel: who drives and who watches, keys, the garage
/// and orders over the socket, a dropped player's car held, progress by player key.
/// </summary>
public class CityGameTests
{
    private static ServerHarness NewHarness(string? db = null, double holdSeconds = 10) => new(o =>
    {
        o.CitySeed = 7;
        o.CityHoldSeconds = holdSeconds;
        if (db != null)
            o.ChatDatabasePath = db;
    });

    private sealed record Car(uint Id, byte Color, byte Model, byte Damage, byte Cargo, float X, float Z, float Speed, string Name);

    private sealed record Frame(double TimeMs, List<Car> Cars, int Traffic, int Walkers, List<uint> Orders);

    private sealed record Profile(int Money, byte Owned, byte Selected, byte[] Damage, uint Deliveries, double Earned,
        double CooldownUntilMs, uint OrderId);

    private static Frame ReadFrame(byte[] b)
    {
        var at = 9;
        var cars = new List<Car>();
        for (int i = 0, n = b[at++]; i < n; i++)
        {
            var id = BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(at));
            float F(int o) => BinaryPrimitives.ReadSingleLittleEndian(b.AsSpan(at + o));
            var nameLength = b[at + 28];
            cars.Add(new Car(id, b[at + 4], b[at + 5], b[at + 6], b[at + 7], F(8), F(12), F(20),
                Encoding.UTF8.GetString(b, at + 29, nameLength)));
            at += 29 + nameLength;
        }
        int traffic = b[at];
        at += 1 + traffic * 18;
        int walkers = b[at];
        at += 1 + walkers * 14;
        var orders = new List<uint>();
        for (int i = 0, n = b[at++]; i < n; i++, at += 17)
            orders.Add(BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(at)));
        Assert.Equal(b.Length, at);
        return new Frame(BinaryPrimitives.ReadDoubleLittleEndian(b.AsSpan(1)), cars, traffic, walkers, orders);
    }

    private static Profile ReadProfile(byte[] b)
    {
        var n = b[7];
        var at = 8 + n;
        return new Profile(BinaryPrimitives.ReadInt32LittleEndian(b.AsSpan(1)), b[5], b[6], b[8..at],
            BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(at)),
            BinaryPrimitives.ReadDoubleLittleEndian(b.AsSpan(at + 4)),
            BinaryPrimitives.ReadDoubleLittleEndian(b.AsSpan(at + 13)),
            BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(at + 21)));
    }

    private static byte[][] Data(FakeLiveConnection conn, byte kind) => conn.Data.Where(d => d[0] == kind).ToArray();
    private static byte[] Welcome(FakeLiveConnection conn) => Data(conn, CityWire.WelcomeMessage).Last();
    private static uint CarOf(FakeLiveConnection conn) => BinaryPrimitives.ReadUInt32LittleEndian(Welcome(conn).AsSpan(1));
    private static Profile LastProfile(FakeLiveConnection conn) => ReadProfile(Data(conn, CityWire.ProfileMessage).Last());
    private static byte[][] Notices(FakeLiveConnection conn, byte kind) =>
        Data(conn, CityWire.NoticeMessage).Where(d => d[1] == kind).ToArray();

    private static async Task<FakeLiveConnection> Hello(ServerHarness h, string player, string name = "Ann")
    {
        var conn = await h.Connect(CityGame.Slug, player, name);
        await h.Send(conn, CityWire.HelloMessage);
        return conn;
    }

    private static async Task<Frame> NextFrame(FakeLiveConnection conn, Func<Frame, bool>? until = null)
    {
        var seen = conn.Frames.Count;
        Frame? frame = null;
        await TestSupport.WaitUntil(() =>
        {
            foreach (var bytes in conn.Frames.Skip(seen))
            {
                seen++;
                var f = ReadFrame(bytes);
                if (until == null || until(f))
                {
                    frame = f;
                    return true;
                }
            }
            return false;
        });
        return frame!;
    }

    private static Task<T> OnCity<T>(ServerHarness h, Func<CitySession, T> read) => h.Server.RunOnTickAsync(() =>
        read((CitySession)h.Service<LiveGames>().SessionOf(CityGame.Slug)!));

    private static Task OnWorld(ServerHarness h, Action<CityWorld> action) => OnCity(h, s =>
    {
        action(s.World);
        return true;
    });

    /// <summary>Takes the first free order and delivers it by putting the car where it has to stand.</summary>
    private static async Task<int> TakeAndDeliver(ServerHarness h, FakeLiveConnection conn)
    {
        var car = CarOf(conn);
        await OnWorld(h, world =>
        {
            var driver = world.Find(car)!;
            var order = world.Orders.Free[0];
            (driver.X, driver.Z, driver.Speed) = (order.X, order.Z, 0);
        });
        await TestSupport.WaitUntil(() => Notices(conn, CityNotice.OrderTaken).Length > 0);
        var delivered = Notices(conn, CityNotice.Delivered).Length;
        await OnWorld(h, world =>
        {
            var driver = world.Find(car)!;
            (driver.X, driver.Z, driver.Speed) = (driver.Order!.ToX, driver.Order.ToZ, 0);
        });
        await TestSupport.WaitUntil(() => Notices(conn, CityNotice.Delivered).Length > delivered);
        // Away from the spot, or the car standing there takes the next order.
        await OnWorld(h, world => (world.Find(car)!.X, world.Find(car)!.Z) = CityMap.Bay(8));
        return BinaryPrimitives.ReadInt32LittleEndian(Notices(conn, CityNotice.Delivered).Last().AsSpan(2));
    }

    [Fact]
    public async Task A_Player_Gets_A_Car_The_City_Comes_In_Frames_And_Keys_Drive_It()
    {
        await using var h = NewHarness();
        var ann = await Hello(h, "p-ann", "Ann");
        var car = CarOf(ann);
        Assert.Equal((ann.Id, CityWire.WatchNone), (car, Welcome(ann)[5]));
        var profile = LastProfile(ann);
        Assert.Equal((0, (byte)1, (byte)0, 0u), (profile.Money, profile.Owned, profile.Selected, profile.OrderId));

        var frame = await NextFrame(ann, f => f.Orders.Count > 0);
        var mine = Assert.Single(frame.Cars);
        Assert.Equal((car, "Ann", (byte)0, (byte)0), (mine.Id, mine.Name, mine.Model, mine.Damage));
        Assert.Equal(CityTraffic.DefaultCount, frame.Traffic);
        Assert.InRange(frame.Orders.Count, 4, 6);
        Assert.True(frame.Walkers >= CityWalkers.DefaultCount);

        await h.Send(ann, CityWire.KeysMessage, 1);
        var moving = await NextFrame(ann, f => f.Cars[0].Speed > 0);
        Assert.True(moving.TimeMs > frame.TimeMs);
        // Keys not repeated: the car lets go of them after 0.4 s and coasts to a stop.
        await NextFrame(ann, f => f.Cars[0].Speed == 0);

        // A second player: another car, another paint, both in everybody's frames.
        var bob = await Hello(h, "p-bob", "Bob");
        var both = await NextFrame(ann, f => f.Cars.Count == 2);
        Assert.Equal(2, both.Cars.Select(c => c.Color).Distinct().Count());
        Assert.Contains(both.Cars, c => c.Id == CarOf(bob) && c.Name == "Bob");

        // Malformed messages are ignored: unknown key bits, a hello with a tail, a short action.
        await h.Send(bob, CityWire.KeysMessage, 32);
        await h.Send(bob, CityWire.HelloMessage, 1);
        await h.Send(bob, CityWire.ActionMessage, CityAction.Repair);
        Assert.Single(Data(bob, CityWire.WelcomeMessage));
        Assert.Equal(0, await OnCity(h, s => (int)s.World.Find(CarOf(bob))!.Keys));
    }

    [Fact]
    public async Task Orders_And_The_Garage_Work_Over_The_Socket()
    {
        await using var h = NewHarness();
        var a = await Hello(h, "p-a");
        var b = await Hello(h, "p-b");
        var before = await NextFrame(b, f => f.Orders.Count > 0);
        var orderId = await OnCity(h, s => s.World.Orders.Free[0].Id);

        await OnWorld(h, world =>
        {
            var driver = world.Find(CarOf(a))!;
            var order = world.Orders.Free.Single(o => o.Id == orderId);
            (driver.X, driver.Z, driver.Speed) = (order.X, order.Z, 0);
        });
        await TestSupport.WaitUntil(() => Notices(a, CityNotice.OrderTaken).Length > 0);
        await TestSupport.WaitUntil(() => LastProfile(a).OrderId == orderId);
        var after = await NextFrame(b);
        Assert.DoesNotContain(orderId, after.Orders);
        Assert.NotEqual(0, after.Cars.Single(c => c.Id == CarOf(a)).Cargo);
        Assert.Empty(Data(b, CityWire.NoticeMessage));

        // Cancelling: back in the pool, 10 s before the next one.
        await h.Send(a, CityWire.ActionMessage, CityAction.CancelOrder, 0);
        Assert.Equal(0u, LastProfile(a).OrderId);
        Assert.True(LastProfile(a).CooldownUntilMs > 0);
        Assert.Single(Notices(a, CityNotice.OrderCancelled));
        Assert.Contains(orderId, (await NextFrame(b)).Orders);

        // The garage: refused where the car stands now, done in the zone.
        await h.Send(a, CityWire.ActionMessage, CityAction.Buy, 1);
        Assert.Single(Notices(a, CityNotice.NotInGarage));
        await OnWorld(h, world =>
        {
            var driver = world.Find(CarOf(a))!;
            var (minX, maxX, minZ, maxZ) = CityMap.Garage;
            (driver.X, driver.Z, driver.Speed) = ((minX + maxX) / 2, (minZ + maxZ) / 2, 0);
            driver.Profile.Money = 900;
            driver.Profile.Revision++;
        });
        await h.Send(a, CityWire.ActionMessage, CityAction.Buy, 1);
        await h.Send(a, CityWire.ActionMessage, CityAction.Select, 1);
        var owner = LastProfile(a);
        Assert.Equal((100, (byte)3, (byte)1), (owner.Money, owner.Owned, owner.Selected));
        Assert.Equal(1, (await NextFrame(b, f => f.Cars.Any(c => c.Model == 1))).Cars.Count(c => c.Model == 1));

        // Somebody who only watches cannot act.
        var watcher = await Hello(h, "p-a");
        await h.Send(watcher, CityWire.ActionMessage, CityAction.Repair, 0);
        Assert.Empty(Data(watcher, CityWire.NoticeMessage));
    }

    [Fact]
    public async Task A_Second_Tab_Of_The_Same_Player_Watches_Then_Takes_The_Same_Car_Over()
    {
        await using var h = NewHarness();
        var tab1 = await Hello(h, "p-ann");
        var tab2 = await Hello(h, "p-ann");
        Assert.Equal((0u, CityWire.WatchOtherTab), (CarOf(tab2), Welcome(tab2)[5]));
        Assert.Single((await NextFrame(tab2)).Cars); // watchers see the city

        // What happens to the player's progress is seen in both tabs.
        await OnWorld(h, world =>
        {
            var profile = world.Find(tab1.Id)!.Profile;
            profile.Money = 77;
            profile.Revision++;
        });
        await TestSupport.WaitUntil(() => LastProfile(tab2).Money == 77);

        await h.Drop(tab1);
        Assert.Equal((tab2.Id, CityWire.WatchNone), (CarOf(tab2), Welcome(tab2)[5]));
        var (drivers, held, money) = await OnCity(h, s => (s.World.Drivers.Count, s.Held, s.World.Find(tab2.Id)!.Profile.Money));
        Assert.Equal((1, 0, 77), (drivers, held, money));
    }

    [Fact]
    public async Task A_Dropped_Player_Gets_The_Car_And_The_Order_Back_Within_The_Hold()
    {
        await using var h = NewHarness();
        var first = await Hello(h, "p-ann", "Ann");
        var other = await Hello(h, "p-bob", "Bob");
        await NextFrame(first, f => f.Orders.Count > 0);
        await OnWorld(h, world =>
        {
            var driver = world.Find(first.Id)!;
            var order = world.Orders.Free[0];
            (driver.X, driver.Z, driver.Speed) = (order.X, order.Z, 0);
        });
        await TestSupport.WaitUntil(() => LastProfile(first).OrderId != 0);
        var orderId = LastProfile(first).OrderId;

        await h.Drop(first);
        Assert.Equal(1, await OnCity(h, s => s.Held));
        // Still there for the others, standing, under the player's name.
        var waiting = await NextFrame(other);
        Assert.Contains(waiting.Cars, c => c.Id == first.Id && c.Name == "Ann");

        var back = await Hello(h, "p-ann", "Ann2");
        Assert.Equal(back.Id, CarOf(back));
        Assert.Equal(orderId, LastProfile(back).OrderId);
        var (held, drivers) = await OnCity(h, s => (s.Held, s.World.Drivers.Count));
        Assert.Equal((0, 2), (held, drivers));
        Assert.Contains((await NextFrame(other)).Cars, c => c.Id == back.Id && c.Name == "Ann2");
    }

    [Fact]
    public async Task A_Car_Not_Claimed_Within_The_Hold_Goes_With_Its_Order_Back_To_The_Pool()
    {
        await using var h = NewHarness(holdSeconds: 0.1);
        var ann = await Hello(h, "p-ann");
        await Hello(h, "p-bob");
        await TestSupport.WaitUntil(() => OnCity(h, s => s.World.Orders.Free.Count > 0).Result);
        await OnWorld(h, world =>
        {
            var driver = world.Find(ann.Id)!;
            var order = world.Orders.Free[0];
            (driver.X, driver.Z, driver.Speed) = (order.X, order.Z, 0);
        });
        await TestSupport.WaitUntil(() => LastProfile(ann).OrderId != 0);
        var orderId = LastProfile(ann).OrderId;

        await h.Drop(ann);
        await TestSupport.WaitUntil(() => OnCity(h, s => s.Held == 0).Result);
        var (drivers, free) = await OnCity(h, s => (s.World.Drivers.Count, s.World.Orders.Free.Any(o => o.Id == orderId)));
        Assert.Equal((1, true), (drivers, free));
    }

    [Fact]
    public async Task A_Full_City_Watches_Until_A_Car_Is_Free()
    {
        await using var h = NewHarness(holdSeconds: 0);
        var drivers = new List<FakeLiveConnection>();
        for (var i = 0; i < CityWorld.Capacity; i++)
            drivers.Add(await Hello(h, $"p-{i}"));
        var late = await Hello(h, "p-late");
        Assert.Equal((0u, CityWire.WatchFull), (CarOf(late), Welcome(late)[5]));
        Assert.Equal(CityWorld.Capacity, (await NextFrame(late)).Cars.Count);

        await h.Drop(drivers[3]);
        Assert.Equal(late.Id, CarOf(late));
    }

    [Fact]
    public async Task Progress_Is_The_Players_Kept_Across_Connections_And_A_Restart()
    {
        using var db = new TempDatabase();
        int earned;
        await using (var h = NewHarness(db.Path, holdSeconds: 0))
        {
            var ann = await Hello(h, "p-ann");
            earned = await TakeAndDeliver(h, ann);
            Assert.True(earned > 0);
            var paid = LastProfile(ann);
            Assert.Equal((earned, 1u, (double)earned), (paid.Money, paid.Deliveries, paid.Earned));
            await OnWorld(h, world =>
            {
                var profile = world.Find(ann.Id)!.Profile;
                profile.Damage[0] = 20;
                profile.Revision++;
            });
            await TestSupport.WaitUntil(() => LastProfile(ann).Damage[0] == 20);
            await h.Drop(ann);

            // Back on another connection: the same progress; another player has their own.
            var again = await Hello(h, "p-ann");
            Assert.Equal(earned, LastProfile(again).Money);
            var bob = await Hello(h, "p-bob");
            Assert.Equal(0, LastProfile(bob).Money);

            // A visitor who earned nothing leaves nothing behind.
            var count = h.Service<CityProgress>().Count;
            var visitor = await Hello(h, "p-visitor");
            await h.Drop(visitor);
            Assert.Equal(count, await h.Server.RunOnTickAsync(() => h.Service<CityProgress>().Count));
        }

        await using (var h = NewHarness(db.Path))
        {
            Assert.Equal(1, h.Service<CityProgress>().Count); // only Ann has anything to keep
            var ann = await Hello(h, "p-ann");
            var profile = LastProfile(ann);
            Assert.Equal((earned, 1u, (byte)1, (byte)0), (profile.Money, profile.Deliveries, profile.Owned, profile.Selected));
            Assert.Equal(new byte[] { 20, 0, 0 }, profile.Damage);
            Assert.Equal(20, (await NextFrame(ann)).Cars[0].Damage);
        }
    }

    private static Task ToStadium(ServerHarness h, FakeLiveConnection conn) => OnWorld(h, world =>
    {
        var driver = world.Find(CarOf(conn))!;
        var (minX, maxX, minZ, maxZ) = CityMap.Stadium;
        (driver.X, driver.Z, driver.Speed, driver.Slip) = ((minX + maxX) / 2, (minZ + maxZ) / 2, 0, 0);
    });

    private static uint RaceIdOf(byte[] state) => BinaryPrimitives.ReadUInt32LittleEndian(state.AsSpan(1));

    [Fact]
    public async Task The_Stadium_Takes_A_Car_Into_A_Race_With_Bots_And_Gives_It_Back_After()
    {
        using var db = new TempDatabase();
        await using (var h = NewHarness(db.Path))
        {
            var ann = await Hello(h, "p-ann", "Ann");
            var bob = await Hello(h, "p-bob", "Bob");
            // Away from the gate: refused.
            await h.Send(ann, CityWire.ActionMessage, CityAction.RaceEnter, 0);
            Assert.Single(Notices(ann, CityNotice.NotAtStadium));
            await OnWorld(h, world => world.Find(CarOf(ann))!.Profile.Money = 2000);

            // At the gate: into the lobby; the shop works there.
            await ToStadium(h, ann);
            await h.Send(ann, CityWire.ActionMessage, CityAction.RaceEnter, 0);
            await TestSupport.WaitUntil(() => Data(ann, CityWire.RaceStateMessage).Length > 0);
            var lobby = Data(ann, CityWire.RaceStateMessage).Last();
            Assert.NotEqual(0u, RaceIdOf(lobby));
            Assert.Equal((byte)RacePhase.Gathering, lobby[5]);
            await h.Send(ann, CityWire.ActionMessage, CityAction.BuyWeapon, RaceRules.Rockets);
            await h.Send(ann, CityWire.ActionMessage, CityAction.BuyArmor, 1);
            Assert.Single(Notices(ann, CityNotice.WeaponBought));
            Assert.Single(Notices(ann, CityNotice.ArmorBought));
            var paid = LastProfile(ann);
            Assert.Equal(2000 - RaceRules.Default.Weapons[1].Price - RaceRules.Default.Armor[1].Price, paid.Money);

            // The car is out of the city: Bob's frames no longer have it.
            var city = await NextFrame(bob, f => f.Cars.All(c => c.Id != CarOf(ann)));
            Assert.Single(city.Cars);

            // Alone: start now. The grid fills with bots; the race comes in frames of its own.
            await h.Send(ann, CityWire.ActionMessage, CityAction.RaceStartNow, 0);
            await TestSupport.WaitUntil(() => ann.Frames.Any(f => f[0] == CityWire.RaceFrameMessage));
            var started = Data(ann, CityWire.RaceStateMessage).Last();
            Assert.Equal(RaceRules.Default.Capacity, started[12]);
            await TestSupport.WaitUntil(() => Data(ann, CityWire.RaceSelfMessage).Length > 0);
            Assert.DoesNotContain(bob.Frames, f => f[0] == CityWire.RaceFrameMessage);
            // Keys with the weapon bits reach the racer.
            await h.Send(ann, CityWire.KeysMessage, 1 | CityRace.KeyGun);
            Assert.Equal(1 | CityRace.KeyGun, await OnCity(h, s => (int)s.Stadium.RaceOf(ann.Id)!.Find(ann.Id)!.Keys));

            // Leaving: back in the city at the gate, the race gone with its only player.
            await h.Send(ann, CityWire.ActionMessage, CityAction.RaceLeave, 0);
            Assert.Equal(0u, RaceIdOf(Data(ann, CityWire.RaceStateMessage).Last()));
            var back = await NextFrame(bob, f => f.Cars.Any(c => c.Id == CarOf(ann)));
            var car = back.Cars.Single(c => c.Id == CarOf(ann));
            Assert.True(CityMap.InStadiumZone(car.X, car.Z));
            Assert.Equal(0, await OnCity(h, s => s.Stadium.Races.Count));
        }

        // What was bought is kept.
        await using (var h = NewHarness(db.Path))
        {
            var ann = await Hello(h, "p-ann");
            var profile = Data(ann, CityWire.ProfileMessage).Last();
            var tail = profile.AsSpan(profile.Length - 14);
            Assert.Equal((byte)3, tail[0]); // the gun and rockets
            Assert.Equal((byte)1, tail[1]); // armour 1
            Assert.Equal(RaceRules.Default.Weapons[1].Pack, tail[4]);
        }
    }

    [Fact]
    public async Task A_Race_Ends_And_Pays_And_The_Car_Comes_Back_To_The_City()
    {
        await using var h = NewHarness();
        var ann = await Hello(h, "p-ann", "Ann");
        await ToStadium(h, ann);
        await h.Send(ann, CityWire.ActionMessage, CityAction.RaceEnter, 0);
        await h.Send(ann, CityWire.ActionMessage, CityAction.RaceStartNow, 0);
        await TestSupport.WaitUntil(() => ann.Frames.Any(f => f[0] == CityWire.RaceFrameMessage));
        // Over the line on the last lap.
        await OnCity(h, s =>
        {
            var race = s.Stadium.RaceOf(ann.Id)!;
            var racer = race.Find(ann.Id)!;
            racer.Lap = race.Rules.Laps;
            racer.NextCheckpoint = 0;
            var (x, z, heading, index) = race.Track.At(race.Track.Length - 1);
            (racer.X, racer.Z, racer.Heading, racer.Speed, racer.Index) = (x, z, heading, 20, index);
            return true;
        });
        await TestSupport.WaitUntil(() => Data(ann, CityWire.RaceResultsMessage).Length > 0, TimeSpan.FromSeconds(10));
        Assert.Single(Notices(ann, CityNotice.RacePrize));
        Assert.Equal(RaceRules.Default.Rewards[0], LastProfile(ann).Money);
        // After the results: back in the city.
        await OnCity(h, s =>
        {
            foreach (var race in s.Stadium.Races)
                for (var i = 0; i < 400 && race.Phase != RacePhase.Over; i++)
                    race.Tick(0.033f);
            return true;
        });
        await TestSupport.WaitUntil(() => RaceIdOf(Data(ann, CityWire.RaceStateMessage).Last()) == 0);
        var frame = await NextFrame(ann, f => f.Cars.Any(c => c.Id == CarOf(ann)));
        Assert.Single(frame.Cars);
    }
}


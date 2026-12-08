using WsServer.Games;

namespace WsServer.Tests;

/// <summary>
/// Voxel City's gameplay: the shared driving step, damage, orders and their pay, the garage,
/// traffic and pedestrians (stepped directly, with a fixed seed). The live channel's side is
/// in <see cref="CityGameTests"/>.
/// </summary>
public class CityGameplayTests
{
    private const float Dt = 0.033f;
    private static readonly CityCars Cars = CityCars.Default;

    private sealed record Told(byte Kind, int Amount, byte Arg);

    private static (CityWorld World, CityDriver Driver, List<Told> Notices) NewWorld(int traffic = 0, int walkers = 0)
    {
        var world = new CityWorld(seed: 7, traffic: traffic, walkers: walkers);
        var notices = new List<Told>();
        world.Notice = (_, kind, amount, arg) => notices.Add(new Told(kind, amount, arg));
        var driver = world.Spawn(1, new CityProfile())!;
        return (world, driver, notices);
    }

    private static void Run(CityWorld world, float seconds)
    {
        for (var t = 0f; t < seconds; t += Dt)
            world.Tick(Dt);
    }

    private static void Park(CityDriver driver, float x, float z)
    {
        (driver.X, driver.Z, driver.Speed, driver.Keys) = (x, z, 0, 0);
    }

    private static void Park(CityDriver driver, (float X, float Z) at) => Park(driver, at.X, at.Z);

    /// <summary>The first spawn bay: out of everybody's way.</summary>
    private static (float X, float Z) Bay => CityMap.Bay(0);

    /// <summary>The middle of the garage zone.</summary>
    private static (float X, float Z) InGarage
    {
        get
        {
            var (minX, maxX, minZ, maxZ) = CityMap.Garage;
            return ((minX + maxX) / 2, (minZ + maxZ) / 2);
        }
    }

    /// <summary>How far from the nearest road axis (signed).</summary>
    private static float OffAxis(float v) => v - CityMap.NearestRoad(v);

    private static CityOrder Take(CityWorld world, CityDriver driver, byte? kind = null)
    {
        world.Tick(Dt); // the pool fills on the first step
        var order = world.Orders.Free.First(o => kind == null || o.Kind == kind);
        Park(driver, order.X, order.Z);
        Run(world, 0.5f);
        Assert.Same(order, driver.Order);
        return order;
    }

    private static void Deliver(CityWorld world, CityDriver driver)
    {
        var order = driver.Order!;
        Park(driver, order.ToX, order.ToZ);
        // Just long enough to hand it over, not to take the next one standing there.
        for (var i = 0; i < 20 && driver.Order == order; i++)
            world.Tick(Dt);
        Assert.NotSame(order, driver.Order);
    }

    /// <summary>Drives the car into the middle block's south wall at that speed (from the sidewalk, between a lamp and a planter).</summary>
    private static void Crash(CityWorld world, CityDriver driver, float speed)
    {
        (driver.X, driver.Z, driver.Heading, driver.Speed, driver.Keys) = (4, 13.5f + 1.85f, 0, speed, 1);
        Assert.True(world.Penetration(driver.X, driver.Z, driver) <= 0);
        world.Tick(Dt);
        Assert.Equal(0, driver.Speed);
        driver.Keys = 0;
    }

    // ---- the driving step ----------------------------------------------------------------

    [Fact]
    public void A_random_drive_hits_things_and_reports_every_impact()
    {
        var random = new Random(42);
        var car = new CarBody { X = Bay.X, Z = Bay.Z, Heading = MathF.PI / 2 };
        var keys = 0;
        float slides = 0, stops = 0;
        for (var i = 0; i < 20_000; i++)
        {
            if (i % 20 == 0)
                keys = random.Next(32);
            var before = car.Velocity;
            var impact = CityPhysics.Step(car, keys, Dt, Cars, Cars[0], 0, CityMap.Penetration);
            Assert.True(CityPhysics.BodyDepth(CityMap.Penetration, car.X, car.Z, car.Heading) <= 0.05f);
            // A stop (straight into something) leaves next to nothing; a slide or a glance goes on.
            if (impact > 0 && car.Velocity < 1)
                stops++;
            else if (impact > 0)
            {
                slides++;
                Assert.True(impact < before + 31 * Dt);
            }
            Assert.True(impact <= before + 31 * Dt + 0.001f);
        }
        Assert.True(slides > 0 && stops > 0, $"the drive should have hit things (slides {slides}, stops {stops})");
    }

    /// <summary>
    /// The same drive as Driving.test.ts "drives the shared sample": the page predicts with this
    /// arithmetic, so the numbers must agree (float vs double: to a few millimetres).
    /// </summary>
    [Fact]
    public void The_shared_sample_drive_ends_where_the_page_expects()
    {
        var car = SampleDrive();
        // A flick of the handbrake, then counter-steered: still sliding right at 2.9 at 30.7 ahead.
        Assert.Equal(72.0796f, car.X, 0.01f);
        Assert.Equal(32.4596f, car.Z, 0.01f);
        Assert.Equal(1.84140f, car.Heading, 0.001f);
        Assert.Equal(30.7346f, car.Speed, 0.01f);
        Assert.Equal(2.92108f, car.Slip, 0.01f);
    }

    private static CarBody SampleDrive()
    {
        var car = new CarBody { Heading = MathF.PI / 2 };
        for (var i = 0; i < 112; i++)
        {
            var keys = i < 60 ? 1 : i < 75 ? 1 | 4 : i < 85 ? 1 | 4 | 16 : 1 | 8;
            CityPhysics.Step(car, keys, Dt, Cars, Cars[0], 0, (_, _) => -1);
        }
        return car;
    }

    private static CarBody AtSpeed(float speed)
    {
        var car = new CarBody();
        for (var i = 0; i < 400 && car.Speed < speed; i++)
            CityPhysics.Step(car, 1, Dt, Cars, Cars[0], 0, (_, _) => -1);
        return car;
    }

    [Fact]
    public void A_sharp_turn_grips_at_moderate_speed_and_slides_out_at_full_speed()
    {
        // 25 units a second, the wheel hard over: the tyres hold.
        var car = AtSpeed(25);
        var most = 0f;
        for (var i = 0; i < 60; i++)
        {
            CityPhysics.Step(car, 2 | 4, Dt, Cars, Cars[0], 0, (_, _) => -1); // coasting, turning
            most = MathF.Max(most, MathF.Abs(car.Slip));
        }
        Assert.True(most < 1, $"slid {most}");
        // Flat out, a short sharp turn slides a little (tyre marks, no drift yet)…
        car = AtSpeed(31);
        for (var i = 0; i < 12; i++)
            CityPhysics.Step(car, 1 | 4, Dt, Cars, Cars[0], 0, (_, _) => -1);
        Assert.InRange(MathF.Abs(car.Slip), 1, Cars.Grip.Breakaway);
        // …held on, the rear lets go: a drift out of the turn.
        for (var i = 0; i < 30; i++)
            CityPhysics.Step(car, 1 | 4, Dt, Cars, Cars[0], 0, (_, _) => -1);
        Assert.True(car.Slip < -Cars.Grip.Breakaway, $"slip {car.Slip}");
        // Straightened out, the tyres catch again.
        for (var i = 0; i < 90; i++)
            CityPhysics.Step(car, 1, Dt, Cars, Cars[0], 0, (_, _) => -1);
        Assert.True(MathF.Abs(car.Slip) < 0.5f, $"slip {car.Slip}");
    }

    [Fact]
    public void The_handbrake_throws_the_car_into_a_drift()
    {
        var car = AtSpeed(20);
        for (var i = 0; i < 15; i++)
            CityPhysics.Step(car, 1 | 4 | 16, Dt, Cars, Cars[0], 0, (_, _) => -1);
        Assert.True(car.Slip < -Cars.Grip.Breakaway, $"slip {car.Slip}");
    }

    [Fact]
    public void The_handbrake_stops_as_hard_as_the_brake_and_a_handbrake_turn_does_not_slide_on()
    {
        float Stop(int keys, out float turned)
        {
            var car = new CarBody { Speed = 31 };
            var steps = 0;
            while (car.Velocity > 0.5f && steps < 400)
            {
                CityPhysics.Step(car, keys, Dt, Cars, Cars[0], 0, (_, _) => -1);
                steps++;
            }
            turned = MathF.Abs(car.Heading);
            return MathF.Sqrt(car.X * car.X + car.Z * car.Z);
        }

        var brake = Stop(2, out _);
        var handbrake = Stop(16, out _);
        Assert.True(handbrake < brake * 1.15f, $"handbrake {handbrake} vs brake {brake}");
        // Wheel over: the tail swings round, and the car stops sooner still.
        var swing = Stop(16 | 4, out var turned);
        Assert.True(swing < handbrake, $"turn {swing} vs straight {handbrake}");
        Assert.True(turned > 1.2f, $"turned {turned}");
    }

    /// <summary>A wall along x = 10 (the car's side of it is x &lt; 10), as a round car of CarRadius meets it.</summary>
    private static float Wall(float x, float z) => x + CityMap.CarRadius - 10;

    /// <summary>A car at that heading with its body just clear of the wall.</summary>
    private static CarBody AtWall(float heading, float speed)
    {
        var x = 10 - CityPhysics.BodyRadius - MathF.Abs(MathF.Sin(heading)) * CityPhysics.BodyReach - 0.01f;
        return new CarBody { X = x, Heading = heading, Speed = speed };
    }

    [Fact]
    public void A_glancing_hit_leads_the_car_along_the_wall_and_a_head_on_one_stops_it()
    {
        // Heading north, a little to the east (0.3 rad), touching the wall: a glance.
        var car = AtWall(0.3f, 20);
        var impact = CityPhysics.Step(car, 1, Dt, Cars, Cars[0], 0, Wall);
        Assert.True(car.Velocity > 18, $"kept {car.Velocity}");
        Assert.True(car.Heading < 0.3f, "turned along the wall");
        Assert.True(car.Z < 0, "went on along the wall");
        Assert.True(impact < CityPhysics.HarmlessImpact, $"impact {impact}");
        for (var i = 0; i < 30; i++)
            CityPhysics.Step(car, 1, Dt, Cars, Cars[0], 0, Wall);
        Assert.True(car.Velocity > 18 && MathF.Abs(car.Heading) < 0.05f, $"{car.Velocity} {car.Heading}");
        Assert.True(CityPhysics.BodyDepth(Wall, car.X, car.Z, car.Heading) <= 0.001f);
        // Straight into it: stopped, the whole speed is the impact.
        var head = AtWall(MathF.PI / 2, 20);
        Assert.True(CityPhysics.Step(head, 1, Dt, Cars, Cars[0], 0, Wall) > 19);
        Assert.True(head.Velocity < 0.5f, $"{head.Velocity}");
    }

    /// <summary>A lamp post at the origin: a round car of CarRadius is that deep in it.</summary>
    private static float Post(float x, float z) => CityMap.CarRadius + 0.15f - MathF.Sqrt(x * x + z * z);

    [Fact]
    public void A_car_passes_close_by_a_post_and_slides_round_one_it_clips()
    {
        // Driving north 1.4 to the side of the post: the old round body (1.65) caught it, the
        // car's own width (1.15 + the post) clears it.
        var car = new CarBody { X = 1.4f, Z = 10, Speed = 20 };
        for (var i = 0; i < 40; i++)
            Assert.Equal(0, CityPhysics.Step(car, 1, Dt, Cars, Cars[0], 0, Post));
        Assert.True(car.Z < -10);
        // Clipping it 0.8 off the middle: the car is pushed round it and drives on.
        car = new CarBody { X = 0.8f, Z = 10, Speed = 20 };
        for (var i = 0; i < 40; i++)
            CityPhysics.Step(car, 1, Dt, Cars, Cars[0], 0, Post);
        Assert.True(car.Z < -8, $"stuck at {car.Z}");
        Assert.True(car.Velocity > 12, $"speed {car.Velocity}");
    }

    [Fact]
    public void A_car_sliding_sideways_is_not_standing_still()
    {
        var car = new CarBody { Speed = 0.5f, Slip = 8 };
        Assert.True(car.Velocity > CityWorld.PickupSpeed);
    }

    [Fact]
    public void Damage_slows_the_car_and_a_wreck_crawls()
    {
        float TopSpeed(int car, int damage)
        {
            var body = new CarBody();
            for (var i = 0; i < 400; i++)
                CityPhysics.Step(body, 1, Dt, Cars, Cars[car], damage, (_, _) => -1);
            return body.Speed;
        }

        // Cars.json is the truth: 40 % of the top speed is lost at full damage (not 50).
        Assert.Equal(0.4f, Cars.DamageSpeedLoss);
        Assert.Equal(31, TopSpeed(0, 0), 3);
        Assert.Equal(31 * 0.8f, TopSpeed(0, 50), 3);
        Assert.Equal(38 * 0.8f, TopSpeed(2, 50), 3);
        Assert.Equal(6, TopSpeed(0, 100), 3);
        Assert.Equal(6, TopSpeed(2, 100), 3);

        // Backwards never faster than forwards.
        var reversing = new CarBody();
        for (var i = 0; i < 400; i++)
            CityPhysics.Step(reversing, 2, Dt, Cars, Cars[0], 100, (_, _) => -1);
        Assert.Equal(-6, reversing.Speed, 3);
    }

    [Fact]
    public void Only_a_real_hit_damages_and_never_more_than_the_cap()
    {
        Assert.Equal(0, CityPhysics.Damage(5.7f, Cars[0]));  // the hardest slide there is
        Assert.Equal(0, CityPhysics.Damage(6.5f, Cars[0]));
        Assert.Equal(4, CityPhysics.Damage(10, Cars[0]));    // floor(4 × 1.2)
        Assert.Equal(2, CityPhysics.Damage(10, Cars[1]));    // the van is sturdier
        Assert.Equal(6, CityPhysics.Damage(10, Cars[2]));    // the sports car is not
        Assert.Equal(18, CityPhysics.Damage(38, Cars[2]));
    }

    [Fact]
    public void A_head_on_hit_damages_the_car_spoils_the_order_and_ends_the_streak()
    {
        var (world, driver, notices) = NewWorld();
        driver.Profile.Streak = 4;
        var order = Take(world, driver, CityOrder.Parcel);

        Crash(world, driver, 20);
        // 20 + one step of acceleration = 20.76 → floor(14.76 × 1.2) = 17 %.
        Assert.Equal(17, driver.Damage);
        Assert.Contains(new Told(CityNotice.Crash, 17, 0), notices);
        Assert.Equal(85, order.Quality);
        Assert.Equal(0, driver.Profile.Streak);

        Crash(world, driver, 31);
        Assert.Equal(35, driver.Damage); // capped at 18 a hit
        Assert.Equal(70, order.Quality);

        // A bump adds nothing, a light hit a little — and neither is worth a notice.
        notices.Clear();
        Crash(world, driver, 7);
        Assert.Equal(37, driver.Damage);
        Assert.Empty(notices);
        Assert.Equal(70, order.Quality);

        // Quality never goes below 40 %.
        for (var i = 0; i < 3; i++)
            Crash(world, driver, 31);
        Assert.Equal(CityOrders.MinQuality, order.Quality);
    }

    [Fact]
    public void A_car_at_100_percent_is_wrecked_and_crawls_at_6()
    {
        var (world, driver, notices) = NewWorld();
        driver.Profile.Damage[0] = 90;
        Crash(world, driver, 31);
        Assert.Equal(100, driver.Damage);
        Assert.Contains(notices, n => n.Kind == CityNotice.Wrecked);

        (driver.X, driver.Z, driver.Heading, driver.Speed, driver.Keys) = (-56, -23, MathF.PI / 2, 0, 1);
        Run(world, 2);
        Assert.Equal(Cars.WreckedSpeed, driver.Speed, 3);
    }

    [Fact]
    public void A_wrecked_car_is_towed_to_the_garage_for_a_tenth_of_the_wallet_at_most_150()
    {
        var (world, driver, notices) = NewWorld();
        var order = Take(world, driver, CityOrder.Passenger);
        driver.Profile.Money = 800;
        driver.Profile.Damage[0] = 100;
        (driver.X, driver.Z, driver.Speed) = (-56, -23, 3);
        notices.Clear();

        world.Act(driver, CityAction.Evacuate, 0);

        Assert.Equal(new Told(CityNotice.Evacuated, 80, CityOrder.Passenger), Assert.Single(notices));
        Assert.Equal(720, driver.Profile.Money);
        // On the garage's pad: it opens, and the wreck can be repaired at once.
        Assert.Equal(InGarage, (driver.X, driver.Z));
        Assert.True(CityWorld.InGarage(driver));
        Assert.Equal((0f, 0f), (driver.Speed, driver.Slip));
        // The passenger waits for somebody else; the car is still a wreck, now at the garage.
        Assert.Null(driver.Order);
        Assert.Contains(order, world.Orders.Free);
        Assert.Equal(100, driver.Damage);

        Assert.Equal(0, CityWorld.EvacuationPrice(0));
        Assert.Equal(9, CityWorld.EvacuationPrice(99));
        Assert.Equal(150, CityWorld.EvacuationPrice(5000));
    }

    [Fact]
    public void Only_a_wreck_out_of_the_garage_is_towed()
    {
        var (world, driver, notices) = NewWorld();
        driver.Profile.Money = 500;
        (driver.X, driver.Z) = (-56, -23);
        driver.Profile.Damage[0] = 99;
        world.Act(driver, CityAction.Evacuate, 0);
        Assert.Empty(notices);
        Assert.Equal((-56f, -23f), (driver.X, driver.Z));

        driver.Profile.Damage[0] = 100;
        Park(driver, InGarage);
        world.Act(driver, CityAction.Evacuate, 0);
        Assert.Empty(notices);

        // Broke: towed for free.
        driver.Profile.Money = 0;
        (driver.X, driver.Z) = (-56, -23);
        world.Act(driver, CityAction.Evacuate, 0);
        Assert.Equal(new Told(CityNotice.Evacuated, 0, 0), Assert.Single(notices));
    }

    [Fact]
    public void The_last_percents_before_a_wreck_count_as_what_they_are()
    {
        // 99 % and the hardest hit there is: the car takes 1 %, not 18 — too little for a
        // notice, the order's quality or the streak.
        var (world, driver, notices) = NewWorld();
        driver.Profile.Streak = 3;
        var order = Take(world, driver, CityOrder.Passenger);
        notices.Clear();
        driver.Profile.Damage[0] = 99;
        Crash(world, driver, 31);
        Assert.Equal(100, driver.Damage);
        Assert.Equal(new Told(CityNotice.Wrecked, 0, 0), Assert.Single(notices));
        Assert.Equal((100, false, 3), (order.Quality, order.Damaged, driver.Profile.Streak));

        // 95 %: 5 are left to take, and that is what the driver is told.
        driver.Profile.Damage[0] = 95;
        notices.Clear();
        Crash(world, driver, 31);
        Assert.Equal([new Told(CityNotice.Crash, 5, 0), new Told(CityNotice.Wrecked, 0, 0)], notices);
        Assert.Equal((90, 0), (order.Quality, driver.Profile.Streak));
    }

    // ---- orders ---------------------------------------------------------------------------

    [Fact]
    public void Pay_follows_the_car_the_quality_the_streak_and_the_clock()
    {
        // A trip of 100: fare 70, 16.33 s allowed.
        var order = new CityOrder { Kind = CityOrder.Passenger, Fare = 70, LimitSeconds = 100f / 12 + 8 };
        var limit = order.LimitSeconds * 1000d;
        Assert.Equal(91, CityOrders.Pay(order, 0, limit * 0.69));  // +30 % tip
        Assert.Equal(70, CityOrders.Pay(order, 0, limit * 0.9));
        Assert.Equal(35, CityOrders.Pay(order, 0, limit + 1));     // late
        Assert.Equal(98, CityOrders.Pay(new CityOrder { Kind = CityOrder.Passenger, Fare = 70, LimitSeconds = order.LimitSeconds, Rate = 1.4f }, 0, limit * 0.9)); // the sports car's passengers
        Assert.Equal(77, CityOrders.Pay(order, 2, limit * 0.9));   // +5 % per clean delivery
        Assert.Equal(105, CityOrders.Pay(order, 30, limit * 0.9)); // up to +50 %
        order.Quality = 80;
        Assert.Equal(56, CityOrders.Pay(order, 0, limit * 0.9));
        Assert.Equal(73, CityOrders.Pay(order, 0, limit * 0.5));   // 70 × 0.8 × 1.3

        // The rate is the car's that picks the order up.
        var orders = new CityOrders(new Random(1));
        orders.Tick(0, drivers: 6);
        var parcel = orders.Free.First(o => o.Kind == CityOrder.Parcel);
        var passenger = orders.Free.First(o => o.Kind == CityOrder.Passenger);
        orders.Take(parcel, 0, Cars[1]);
        orders.Take(passenger, 0, Cars[2]);
        Assert.Equal((1.6f, 1.4f), (parcel.Rate, passenger.Rate));
        Assert.Equal((int)Math.Round(parcel.Fare * 1.6, MidpointRounding.AwayFromZero), CityOrders.PayNow(parcel, 0));
    }

    [Fact]
    public void The_pool_follows_the_drivers_and_every_spot_is_reachable()
    {
        Assert.Equal(6, CityOrders.Target(1));
        Assert.Equal(16, CityOrders.Target(6));
        Assert.Equal(16, CityOrders.Target(16));

        Assert.True(CityOrders.Spots.Count > 100);
        Assert.All(CityOrders.Spots, s =>
        {
            Assert.True(CityMap.Clearance(s.X, s.Z) >= 1, $"({s.X}, {s.Z}) is in something");
            Assert.True(MathF.Max(MathF.Abs(s.X), MathF.Abs(s.Z)) < CityMap.Limit);
        });

        // Every spot (a pickup or a destination) can be served: a car fits on the asphalt
        // (half the road less its radius from the axis at most), free of everything, within the pickup radius.
        Assert.All(CityOrders.Spots, s =>
        {
            var served = false;
            for (var x = s.X - 9; x <= s.X + 9 && !served; x += 0.5f)
                for (var z = s.Z - 9; z <= s.Z + 9 && !served; z += 0.5f)
                {
                    var onRoad = MathF.Abs(OffAxis(x)) <= CityMap.RoadHalf - CityMap.CarRadius
                        || MathF.Abs(OffAxis(z)) <= CityMap.RoadHalf - CityMap.CarRadius;
                    var near = MathF.Sqrt((x - s.X) * (x - s.X) + (z - s.Z) * (z - s.Z)) <= CityWorld.PickupRadius - 0.5f;
                    served = onRoad && near && CityMap.Penetration(x, z) <= 0;
                }
            Assert.True(served, $"no place to stop at ({s.X}, {s.Z})");
            // And without leaving the lane next to it.
            var half = CityMap.RoadHalf / 2;
            var lane = MathF.Abs(OffAxis(s.X)) < MathF.Abs(OffAxis(s.Z))
                ? (X: CityMap.NearestRoad(s.X) + MathF.Sign(OffAxis(s.X)) * half, s.Z)
                : (s.X, Z: CityMap.NearestRoad(s.Z) + MathF.Sign(OffAxis(s.Z)) * half);
            Assert.True(CityMap.Penetration(lane.Item1, lane.Item2) <= 0, $"the lane at ({s.X}, {s.Z}) is blocked");
        });

        var orders = new CityOrders(new Random(3));
        orders.Tick(0, drivers: 6);
        Assert.Equal(16, orders.Free.Count);
        Assert.All(orders.Free, o =>
        {
            var trip = MathF.Abs(o.ToX - o.X) + MathF.Abs(o.ToZ - o.Z);
            Assert.True(trip >= CityOrders.MinTrip);
            Assert.Equal((int)MathF.Round(20 + 0.5f * trip, MidpointRounding.AwayFromZero), o.Reward);
            Assert.Equal(trip / 12 + 8, o.LimitSeconds, 3);
            Assert.Contains((o.X, o.Z), CityOrders.Spots);
            Assert.Contains((o.ToX, o.ToZ), CityOrders.Spots);
        });
        Assert.Equal(orders.Free.Count, orders.Free.Select(o => o.Id).Distinct().Count());
        Assert.InRange(orders.Free.Count(o => o.Kind == CityOrder.Passenger), 7, 9);
    }

    [Fact]
    public void The_pool_never_exceeds_its_size_and_a_carried_orders_place_stays_taken()
    {
        var (world, driver, _) = NewWorld();
        var target = CityOrders.Target(1);

        // Cancelled before the replacement came: the replacement is called off.
        var order = Take(world, driver);
        Assert.Equal(target - 1, world.Orders.Free.Count);
        world.Act(driver, CityAction.CancelOrder, 0);
        Assert.Equal(target, world.Orders.Free.Count);
        Park(driver, Bay);
        Run(world, 12);
        Assert.Equal(target, world.Orders.Free.Count);
        Assert.Contains(order, world.Orders.Free);

        // While it is carried nothing new appears at its pickup, however often the pool turns over.
        order = Take(world, driver);
        Park(driver, Bay);
        for (var i = 0; i < 4000; i++)
        {
            world.Tick(Dt);
            Assert.True(world.Orders.Free.Count <= target);
            Assert.DoesNotContain(world.Orders.Free, o => MathF.Abs(o.X - order.X) + MathF.Abs(o.Z - order.Z) < 12);
            // Keep the pool turning: take the newest away by hand, as another driver would.
            if (i % 300 == 299)
            {
                var other = world.Orders.Free[^1];
                world.Orders.Take(other, world.TimeMs, Cars[0]);
                world.Orders.Complete(other);
            }
        }

        // Cancelled after the replacement came: the pool is full, the returned order stays, the newest goes.
        Run(world, 9);
        Assert.Equal(target, world.Orders.Free.Count);
        world.Act(driver, CityAction.CancelOrder, 0);
        Assert.Equal(target, world.Orders.Free.Count);
        Assert.Contains(order, world.Orders.Free);
        Assert.Equal(target, world.Orders.Free.Select(o => o.Id).Distinct().Count());

        // Drivers leave: the pool shrinks with them, and stays within 16 whatever happens.
        var orders = new CityOrders(new Random(3));
        orders.Tick(0, drivers: 16);
        Assert.Equal(16, orders.Free.Count);
        var carried = orders.Free.Take(5).ToList();
        carried.ForEach(o => orders.Take(o, 0, Cars[0]));
        orders.Tick(60_000, drivers: 16);
        orders.Tick(120_000, drivers: 16);
        Assert.Equal(16, orders.Free.Count);
        carried.ForEach(orders.Return);
        Assert.Equal(16, orders.Free.Count);
        Assert.All(carried, o => Assert.Contains(o, orders.Free));
        orders.Tick(121_000, drivers: 1);
        Assert.Equal(6, orders.Free.Count);
        orders.Tick(200_000, drivers: 1);
        Assert.Equal(6, orders.Free.Count);
    }

    [Fact]
    public void A_fast_clean_delivery_pays_the_fare_with_a_tip_and_starts_a_streak()
    {
        var (world, driver, notices) = NewWorld();
        var order = Take(world, driver);
        Assert.DoesNotContain(order, world.Orders.Free);
        Assert.Contains(new Told(CityNotice.OrderTaken, order.Reward, order.Kind), notices);

        Deliver(world, driver);
        var paid = (int)Math.Round(order.Fare * 1.3, MidpointRounding.AwayFromZero);
        Assert.Equal(paid, driver.Profile.Money);
        Assert.Equal(paid, driver.Profile.Earned);
        Assert.Equal((1, 1), (driver.Profile.Deliveries, driver.Profile.Streak));
        Assert.Contains(new Told(CityNotice.Delivered, paid, (byte)(order.Kind | CityNotice.TipFlag)), notices);

        // The next clean one pays 5 % more.
        var second = Take(world, driver);
        Deliver(world, driver);
        Assert.Equal(paid + (int)Math.Round(second.Fare * 1.05 * 1.3, MidpointRounding.AwayFromZero), driver.Profile.Money);
        Assert.Equal(2, driver.Profile.Streak);

        // A taken order's place is filled a few seconds later, somewhere else.
        Park(driver, Bay);
        Run(world, 9);
        Assert.Equal(CityOrders.Target(1), world.Orders.Free.Count);
    }

    [Fact]
    public void A_late_delivery_pays_half_and_one_with_hits_less_and_breaks_the_streak()
    {
        var (world, driver, notices) = NewWorld();
        var order = Take(world, driver, CityOrder.Passenger);
        Park(driver, Bay);
        Run(world, order.LimitSeconds + 1);
        Deliver(world, driver);
        var late = (int)Math.Round(order.Fare * 0.5, MidpointRounding.AwayFromZero);
        Assert.Equal(late, driver.Profile.Money);
        Assert.Contains(new Told(CityNotice.DeliveredLate, late, CityOrder.Passenger), notices);
        Assert.Equal(1, driver.Profile.Streak); // late, but nobody was hurt

        var hit = Take(world, driver, CityOrder.Passenger);
        Crash(world, driver, 20);
        Deliver(world, driver);
        // One hit with a passenger: 90 %; the streak was lost with the hit, so no bonus.
        Assert.Equal(late + (int)Math.Round(hit.Fare * 0.9 * 1.3, MidpointRounding.AwayFromZero), driver.Profile.Money);
        Assert.Equal(0, driver.Profile.Streak);
    }

    [Fact]
    public void An_order_needs_a_stop_next_to_it_and_one_car_carries_one()
    {
        var (world, driver, _) = NewWorld();
        world.Tick(Dt);
        var order = world.Orders.Free[0];

        // Too far.
        Park(driver, order.X + 9.5f, order.Z);
        Run(world, 1);
        Assert.Null(driver.Order);
        // Rolling past too fast (the speed is kept up by hand: nothing here steps on the pedal).
        for (var i = 0; i < 30; i++)
        {
            (driver.X, driver.Z, driver.Speed) = (order.X, order.Z, 6);
            world.Tick(Dt);
        }
        Assert.Null(driver.Order);
        // Not long enough.
        Park(driver, order.X, order.Z);
        Run(world, 0.2f);
        Assert.Null(driver.Order);
        Run(world, 0.3f);
        Assert.Same(order, driver.Order);

        // With an order aboard, another one's spot does nothing.
        var other = world.Orders.Free[0];
        Park(driver, other.X, other.Z);
        Run(world, 1);
        Assert.Same(order, driver.Order);
        Assert.Contains(other, world.Orders.Free);

        // Leaving the city puts the order back.
        world.Remove(driver.ClientId);
        Assert.Contains(order, world.Orders.Free);
    }

    [Fact]
    public void A_cancelled_order_returns_to_the_pool_and_nothing_is_taken_for_10_seconds()
    {
        var (world, driver, notices) = NewWorld();
        var order = Take(world, driver);
        world.Act(driver, CityAction.CancelOrder, 0);
        Assert.Null(driver.Order);
        Assert.Contains(order, world.Orders.Free);
        Assert.Contains(notices, n => n.Kind == CityNotice.OrderCancelled);
        Assert.Equal(world.TimeMs + CityWorld.CancelCooldownMs, driver.CooldownUntilMs);
        Assert.Equal(0, driver.Profile.Money);

        Run(world, 9);
        Assert.Null(driver.Order); // still standing on it
        Run(world, 2);
        Assert.Same(order, driver.Order);
        Assert.Equal(100, order.Quality);
    }

    // ---- the garage -------------------------------------------------------------------------

    [Fact]
    public void The_garage_works_only_standing_in_its_zone()
    {
        var (world, driver, notices) = NewWorld();
        driver.Profile.Money = 5000;
        // The first bay is left of the zone.
        Assert.False(CityWorld.InGarage(driver));
        foreach (var action in new[] { CityAction.Buy, CityAction.Select, CityAction.Repair })
            world.Act(driver, action, 1);
        Assert.Equal(3, notices.Count(n => n.Kind == CityNotice.NotInGarage));
        Assert.Equal((5000, 1), (driver.Profile.Money, driver.Profile.Owned));

        // Inside, but rolling.
        notices.Clear();
        (driver.X, driver.Z, driver.Speed) = (InGarage.X, InGarage.Z, 2);
        world.Act(driver, CityAction.Buy, 1);
        Assert.Equal(CityNotice.NotInGarage, Assert.Single(notices).Kind);

        driver.Speed = 0;
        world.Act(driver, CityAction.Buy, 1);
        Assert.Equal(3, driver.Profile.Owned);
    }

    [Fact]
    public void Buying_and_selecting_a_car_keeps_the_order()
    {
        var (world, driver, notices) = NewWorld();
        var order = Take(world, driver, CityOrder.Parcel);
        Park(driver, InGarage);
        notices.Clear();

        world.Act(driver, CityAction.Buy, 1);
        Assert.Equal(new Told(CityNotice.NotEnoughMoney, 800, 1), Assert.Single(notices));
        world.Act(driver, CityAction.Select, 1); // not owned: nothing
        Assert.Equal(0, driver.Model);

        driver.Profile.Money = 1000;
        world.Act(driver, CityAction.Buy, 1);
        Assert.Contains(new Told(CityNotice.Bought, 800, 1), notices);
        Assert.Equal((200, 3, 0), (driver.Profile.Money, driver.Profile.Owned, driver.Model));
        world.Act(driver, CityAction.Buy, 1); // owned already: not charged twice
        Assert.Equal(200, driver.Profile.Money);
        world.Act(driver, CityAction.Buy, 9); // no such car
        Assert.Equal(3, driver.Profile.Owned);

        var (x, z) = (driver.X, driver.Z);
        world.Act(driver, CityAction.Select, 1);
        Assert.Contains(new Told(CityNotice.Selected, 0, 1), notices);
        Assert.Equal((1, x, z), (driver.Model, driver.X, driver.Z));
        Assert.Same(order, driver.Order);

        // Each car has its own damage.
        driver.Profile.Damage[1] = 30;
        Assert.Equal(30, driver.Damage);
        world.Act(driver, CityAction.Select, 0);
        Assert.Equal(0, driver.Damage);
        world.Act(driver, CityAction.Select, 1);

        // The parcel was picked up by the taxi: arriving in the van does not make it a van's fare.
        Assert.Equal(order.Reward, CityOrders.PayNow(order, 0));
        Deliver(world, driver);
        Assert.Equal(200 + (int)Math.Round(order.Fare * 1.3, MidpointRounding.AwayFromZero), driver.Profile.Money);

        // The next one the van picks up itself: ×1.6.
        var vans = Take(world, driver, CityOrder.Parcel);
        Assert.Equal(1.6f, vans.Rate);
        var before = driver.Profile.Money;
        Deliver(world, driver);
        Assert.Equal(before + (int)Math.Round(vans.Fare * 1.6 * 1.05 * 1.3, MidpointRounding.AwayFromZero), driver.Profile.Money);
    }

    [Fact]
    public void Repair_takes_what_the_money_covers_and_the_taxi_is_insured_down_to_half()
    {
        var (world, driver, notices) = NewWorld();
        var profile = driver.Profile;
        Park(driver, InGarage);
        world.Act(driver, CityAction.Repair, 0); // nothing to repair
        Assert.Empty(notices);

        // The whole of it.
        (profile.Money, profile.Damage[0]) = (200, 40);
        world.Act(driver, CityAction.Repair, 0);
        Assert.Equal((80, 0), (profile.Money, driver.Damage));
        Assert.Equal(new Told(CityNotice.Repaired, 120, 0), Assert.Single(notices));

        // A part: 50 ₽ is 16 % of a taxi.
        notices.Clear();
        (profile.Money, profile.Damage[0]) = (50, 40);
        world.Act(driver, CityAction.Repair, 0);
        Assert.Equal((2, 24), (profile.Money, driver.Damage));
        Assert.Equal(new Told(CityNotice.Repaired, 48, 0), Assert.Single(notices));

        // Nothing: the taxi is not below the insured half.
        notices.Clear();
        world.Act(driver, CityAction.Repair, 0);
        Assert.Equal((2, 24), (profile.Money, driver.Damage));
        Assert.Equal(new Told(CityNotice.NotEnoughMoney, 72, 0), Assert.Single(notices));

        // A broke driver's taxi: what the money covers, then free down to 50 %.
        notices.Clear();
        (profile.Money, profile.Damage[0]) = (10, 100);
        world.Act(driver, CityAction.Repair, 0);
        Assert.Equal((1, 50), (profile.Money, driver.Damage));
        Assert.Equal([new Told(CityNotice.Repaired, 9, 0), new Told(CityNotice.FreeRepair, 47, 0)], notices);

        // No insurance for the sports car (6 ₽ a percent).
        notices.Clear();
        (profile.Owned, profile.Selected, profile.Money, profile.Damage[2]) = (5, 2, 5, 80);
        world.Act(driver, CityAction.Repair, 0);
        Assert.Equal((5, 80), (profile.Money, driver.Damage));
        Assert.Equal(new Told(CityNotice.NotEnoughMoney, 480, 2), Assert.Single(notices));
    }

    // ---- pedestrians ------------------------------------------------------------------------

    [Fact]
    public void A_fast_car_knocks_a_pedestrian_down_once_and_a_slow_one_makes_them_jump()
    {
        var walkers = new CityWalkers(new Random(5));
        Assert.Equal(CityWalkers.DefaultCount, walkers.Walkers.Count);
        var walker = walkers.Walkers[0];
        var falls = 0;
        var car = new CarBody { X = walker.X + 1, Z = walker.Z, Speed = 9 };
        for (var t = 0f; t < 2.5f; t += Dt)
            walkers.Tick(Dt, [car], (w, c) =>
            {
                Assert.Same(walker, w);
                Assert.Same(car, c);
                falls++;
            });
        Assert.Equal(1, falls);
        Assert.Equal(CityWalkers.Down, walker.State);

        // Up again after 3 s — and a car still racing over the spot knocks them down anew.
        for (var t = 0f; t < 1; t += Dt)
            walkers.Tick(Dt, [], null);
        Assert.Equal(CityWalkers.Standing, walker.State);
        walkers.Tick(Dt, [car], (_, _) => falls++);
        Assert.Equal(2, falls);

        // Slower than 8: out of the way, on their feet.
        var other = walkers.Walkers[1];
        var slow = new CarBody { X = other.X + 0.5f, Z = other.Z, Speed = 7.9f };
        walkers.Tick(Dt, [slow], (_, _) => Assert.Fail("a slow car knocks nobody down"));
        Assert.NotEqual(CityWalkers.Down, other.State);
        Assert.True(MathF.Sqrt((other.X - slow.X) * (other.X - slow.X) + (other.Z - slow.Z) * (other.Z - slow.Z))
            >= CityWalkers.HitRadius - WalkStep());

        static float WalkStep() => CityWalkers.WalkSpeed * Dt + 0.001f;
    }

    [Fact]
    public void Pedestrians_keep_to_the_sidewalks_of_the_inner_blocks_and_cross_at_the_corners()
    {
        const float E = 0.01f;
        // Every block's sidewalk lines: an axis plus or minus the sidewalk's line.
        var axes = CityMap.RoadCenters;
        var Lines = axes.SelectMany((a, i) => new[] { i > 0 ? a - CityWalkers.Sidewalk : float.NaN, i < axes.Count - 1 ? a + CityWalkers.Sidewalk : float.NaN })
            .Where(l => !float.IsNaN(l)).Order().ToArray();
        bool OnRoad(float at) => axes.Skip(1).SkipLast(1).Any(a => MathF.Abs(at - a) < CityWalkers.Sidewalk - 1);
        var walkers = new CityWalkers(new Random(11));
        var crossed = false;
        for (var i = 0; i < 40_000; i++)
        {
            walkers.Tick(Dt, [], null);
            foreach (var w in walkers.Walkers)
            {
                // On a block's ring, or between two blocks on the corner's line.
                var (lo, hi) = (Lines[0], Lines[^1]);
                var onLineX = Lines.Any(l => MathF.Abs(w.X - l) < E);
                var onLineZ = Lines.Any(l => MathF.Abs(w.Z - l) < E);
                Assert.True((onLineX && w.Z >= lo - E && w.Z <= hi + E) || (onLineZ && w.X >= lo - E && w.X <= hi + E),
                    $"walker at ({w.X}, {w.Z})");
                crossed |= OnRoad(w.X) || OnRoad(w.Z);
            }
        }
        Assert.True(crossed);
    }

    [Fact]
    public void A_knocked_down_pedestrian_costs_the_driver_50_once_and_never_below_zero()
    {
        var (world, driver, notices) = NewWorld(walkers: CityWalkers.DefaultCount);
        var order = Take(world, driver, CityOrder.Passenger);
        notices.Clear();
        driver.Profile.Money = 70;

        // Somebody walking where a car fits (the sidewalk has trees and lamps on it).
        CityWalkers.Walker? walker = null;
        for (var i = 0; i < 2000 && walker == null; i++)
        {
            Park(driver, Bay);
            world.Tick(Dt);
            walker = world.Walkers.Walkers.FirstOrDefault(w =>
                w.State == CityWalkers.Walking && world.Penetration(w.X, w.Z, driver) < -0.5f);
        }
        Assert.NotNull(walker);

        void RaceOver()
        {
            (driver.X, driver.Z, driver.Speed) = (walker.X, walker.Z, 12);
            world.Tick(Dt);
        }

        for (var i = 0; i < 30; i++)
            RaceOver();
        Assert.Equal(CityWalkers.Down, walker.State);
        Assert.Equal(20, driver.Profile.Money);
        Assert.Equal(new Told(CityNotice.PedestrianFine, 50, 0), Assert.Single(notices));
        Assert.Equal(90, order.Quality); // the passenger saw it

        // They get up; the next fall is a new fine — as much of it as there is money.
        Park(driver, Bay);
        Run(world, 5);
        Assert.NotEqual(CityWalkers.Down, walker.State);
        for (var i = 0; i < 300 && walker.State != CityWalkers.Down; i++) // until it is clear of the lamps and planters
            RaceOver();
        Assert.Equal(0, driver.Profile.Money);
        Assert.Equal(new Told(CityNotice.PedestrianFine, 20, 0), notices[^1]);
    }

    // ---- traffic ----------------------------------------------------------------------------

    private static (float X, float Z) Forward(CityTraffic.Npc car) => (MathF.Sin(car.Heading), -MathF.Cos(car.Heading));

    [Theory]
    [InlineData(5)]
    [InlineData(11)]
    [InlineData(23)]
    [InlineData(1001)]
    public void Traffic_keeps_right_never_enters_the_garage_street_and_turns_round_in_its_dead_end(int seed)
    {
        var traffic = new CityTraffic(new Random(seed));
        Assert.Equal(CityTraffic.DefaultCount, traffic.Cars.Count);
        Assert.Equal(traffic.Cars.Count, traffic.Cars.Select(c => c.Id).Distinct().Count());
        var deadEnd = false;
        var ghosts = 0;
        // The garage street: between the nodes x = −84 and −28 on the road z = 84.
        var (roads, half) = (CityMap.RoadCenters, CityMap.RoadHalf);
        var (streetFrom, streetTo, streetZ) = (roads[0] + half, roads[1] - half, roads[^1]);
        var lane = half / 2;
        for (var i = 0; i < 40_000; i++)
        {
            traffic.Tick(Dt, [], 0);
            foreach (var car in traffic.Cars)
            {
                Assert.False(car.X > streetFrom && car.X < streetTo && MathF.Abs(car.Z - streetZ) < half,
                    $"on the garage street: ({car.X}, {car.Z})");
                Assert.InRange(car.Speed, 0, CityTraffic.CruiseSpeed + 0.001f);
                deadEnd |= car.X < streetFrom && car.Z > streetZ - half;
                // Solid cars never overlap, on a street or turning through an intersection.
                foreach (var other in traffic.Cars)
                    if (other.Id < car.Id && !other.Ghost && !car.Ghost)
                        Assert.True(MathF.Sqrt((car.X - other.X) * (car.X - other.X) + (car.Z - other.Z) * (car.Z - other.Z))
                            >= 2 * CityMap.CarRadius, $"step {i}: {car.Id} and {other.Id} overlap at ({car.X}, {car.Z})");
                ghosts += car.Ghost ? 1 : 0;

                // On a street (away from the intersections): the middle of the right-hand lane.
                var (fx, fz) = Forward(car);
                var alongX = MathF.Abs(fx) > 0.999f;
                var alongZ = MathF.Abs(fz) > 0.999f;
                if (alongX && MathF.Abs(OffAxis(car.X)) > half + 1)
                    Assert.Equal(lane * fx, OffAxis(car.Z), 2);
                if (alongZ && MathF.Abs(OffAxis(car.Z)) > half + 1)
                    Assert.Equal(-lane * fz, OffAxis(car.X), 2);
            }
        }
        Assert.True(deadEnd, "nobody visited the dead end");
        // Jams at the intersections resolve themselves: ghosts are rare and pass.
        Assert.True(ghosts < 40_000 * traffic.Cars.Count / 10, $"ghost steps: {ghosts}");
        Assert.All(traffic.Cars, c => Assert.True(MathF.Max(MathF.Abs(c.X), MathF.Abs(c.Z)) < roads[^1] + half + 2));
    }

    [Fact]
    public void Traffic_brakes_behind_a_stopped_car_and_after_8_seconds_passes_as_a_ghost()
    {
        var traffic = new CityTraffic(new Random(3), count: 1);
        var car = traffic.Cars[0];
        // Until it is in the first half of a street: room to stop before the intersection.
        var half = CityMap.RoadHalf;
        for (var i = 0; i < 2000; i++)
        {
            traffic.Tick(Dt, [], 0);
            var (dx, dz) = Forward(car);
            var along = MathF.Abs(dx) > 0.999f ? car.X : car.Z;
            var ahead = MathF.Abs(dx) > 0.999f ? dx : dz;
            // Just left an intersection: the node behind is the nearest one.
            if (MathF.Abs(OffAxis(along)) > half + 2 && MathF.Abs(OffAxis(along)) < half + 6 && OffAxis(along) * ahead > 0)
                break;
        }
        Assert.Equal(CityTraffic.CruiseSpeed, car.Speed, 2);

        var (fx, fz) = Forward(car);
        var stopped = new CityObstacle(car.X + fx * 9, car.Z + fz * 9, CityMap.CarRadius);
        float Distance() => MathF.Sqrt((car.X - stopped.X) * (car.X - stopped.X) + (car.Z - stopped.Z) * (car.Z - stopped.Z));

        for (var t = 0f; t < 4; t += Dt)
            traffic.Tick(Dt, [stopped], 1);
        Assert.True(car.Speed < 0.1f, $"speed {car.Speed}");
        Assert.True(Distance() > 2 * CityMap.CarRadius + 1, $"stopped {Distance()} away");
        Assert.False(car.Ghost);

        // A car in the next lane (the oncoming one, half a road aside) is nobody's business.
        var free = new CityTraffic(new Random(3), count: 1);
        var passing = free.Cars[0];
        var (px, pz) = Forward(passing);
        for (var t = 0f; t < 1; t += Dt)
            free.Tick(Dt, [new CityObstacle(passing.X + px * 5 + pz * half, passing.Z + pz * 5 - px * half, CityMap.CarRadius)], 1);
        Assert.Equal(CityTraffic.CruiseSpeed, passing.Speed, 2);

        for (var t = 0f; t < 5.5f; t += Dt)
            traffic.Tick(Dt, [stopped], 1);
        Assert.True(car.Ghost);
        for (var t = 0f; t < 3; t += Dt)
            traffic.Tick(Dt, [stopped], 1);
        // Through it and solid again on the other side.
        Assert.False(car.Ghost);
        Assert.True(Distance() > 2 * CityMap.CarRadius);
        Assert.True(car.Speed > 5);
    }

    [Fact]
    public void Traffic_is_solid_for_the_players_unless_it_is_a_ghost()
    {
        var (world, driver, _) = NewWorld(traffic: CityTraffic.DefaultCount);
        var npc = world.Traffic.Cars[0];
        Assert.True(world.Penetration(npc.X, npc.Z, driver) > 3);
        npc.Ghost = true;
        Assert.True(world.Penetration(npc.X + 0.01f, npc.Z, driver) <= 0 ||
                    world.Traffic.Cars.Skip(1).Any(o => MathF.Abs(o.X - npc.X) + MathF.Abs(o.Z - npc.Z) < 4));
    }
}

namespace WsServer.Games;

/// <summary>A player's car in the city.</summary>
public sealed class CityDriver : CarBody
{
    /// <summary>The live connection driving it (changes when the player comes back on another one).</summary>
    public uint ClientId { get; internal set; }
    public required CityProfile Profile;
    public byte Keys;
    public byte Color;
    public CityOrder? Order;
    /// <summary>No order can be taken before this (after a cancel).</summary>
    public double CooldownUntilMs;
    /// <summary>Something only this driver sees changed (the order, the streak): the profile is re-sent.</summary>
    public bool Dirty = true;
    internal uint HoldId;
    internal float Hold;
    /// <summary>At the stadium: the car is out of the city (not driven, not solid, not in the frames).</summary>
    public bool Away { get; internal set; }

    public byte Model => Profile.Selected;
    public byte Damage => Profile.Damage[Profile.Selected];
}

/// <summary>
/// The Voxel City simulation: players' cars, traffic, pedestrians, orders, the garage.
/// Knows nothing about sockets (<see cref="CitySession"/> does), so a test can step
/// it with a fixed seed. Tick thread only.
/// </summary>
public sealed class CityWorld
{
    public const int Capacity = 16;
    public const float PickupRadius = 9;
    public const float PickupSpeed = 4;
    public const float PickupSeconds = 0.4f;
    public const double CancelCooldownMs = 10_000;
    public const int PedestrianFine = 50;
    /// <summary>A hit adding at least this much damage is told to the driver and spoils the order and the streak.</summary>
    public const int NoticeableDamage = 3;
    public const float GarageSpeed = 1.5f;
    /// <summary>The insurance: a taxi nobody can pay for is repaired down to this for free.</summary>
    public const int FreeRepairTo = 50;
    /// <summary>The tow truck takes this share of the wallet…</summary>
    public const float EvacuationShare = 0.1f;
    /// <summary>…but never more than this; an empty wallet pays nothing.</summary>
    public const int EvacuationMaxPrice = 150;

    /// <summary>What towing a wrecked car to the garage costs (the page shows the same).</summary>
    public static int EvacuationPrice(int money) =>
        Math.Min(EvacuationMaxPrice, (int)MathF.Floor(Math.Max(0, money) * EvacuationShare));

    private readonly CityCars _cars;
    private readonly Dictionary<uint, CityDriver> _drivers = new();
    private readonly List<CarBody> _bodies = new();
    private readonly List<CityObstacle> _obstacles = new();
    // Made once: the tick allocates nothing per car.
    private readonly Func<float, float, float> _depth;
    private readonly Action<CityWalkers.Walker, CarBody> _knocked;
    private CityDriver? _stepping;

    public CityTraffic Traffic { get; }
    public CityWalkers Walkers { get; }
    public CityOrders Orders { get; }
    public double TimeMs { get; private set; }
    public IReadOnlyCollection<CityDriver> Drivers => _drivers.Values;
    /// <summary>Drivers in the city now (not away at the stadium).</summary>
    public int Present
    {
        get
        {
            var n = 0;
            foreach (var driver in _drivers.Values)
                if (!driver.Away)
                    n++;
            return n;
        }
    }

    /// <summary>A one-off message for a driver: kind (<see cref="CityNotice"/>), amount, argument.</summary>
    public Action<CityDriver, byte, int, byte>? Notice;
    /// <summary>A driver has just been paid for an order.</summary>
    public Action<CityDriver>? Delivered;

    public CityWorld(int seed, CityCars? cars = null, int traffic = CityTraffic.DefaultCount,
        int walkers = CityWalkers.DefaultCount)
    {
        _cars = cars ?? CityCars.Default;
        _depth = (x, z) => Penetration(x, z, _stepping);
        _knocked = (_, car) => Knocked((CityDriver)car);
        // One stream each, so a test of one subsystem does not depend on what another drew.
        Traffic = new CityTraffic(new Random(seed), traffic);
        Walkers = new CityWalkers(new Random(seed + 1), walkers);
        Orders = new CityOrders(new Random(seed + 2));
    }

    public CityDriver? Find(uint clientId) => _drivers.GetValueOrDefault(clientId);

    /// <summary>Puts a new car into a free bay on the garage street; null when the city is full.</summary>
    public CityDriver? Spawn(uint clientId, CityProfile profile)
    {
        if (_drivers.Count >= Capacity)
            return null;
        for (var bay = 0; bay < Capacity; bay++)
        {
            var (x, z) = CityMap.Bay(bay);
            if (Penetration(x, z, null) > 0)
                continue;
            var driver = new CityDriver
            {
                Profile = profile,
                X = x,
                Z = z,
                Heading = MathF.PI / 2,
                Color = FreeColor(),
            };
            driver.ClientId = clientId;
            _drivers.Add(clientId, driver);
            return driver;
        }
        return null;
    }

    /// <summary>The car goes on with another connection (the same player, back or in another tab).</summary>
    public bool Rekey(uint from, uint to)
    {
        if (from == to || _drivers.ContainsKey(to) || !_drivers.Remove(from, out var driver))
            return false;
        driver.ClientId = to;
        _drivers.Add(to, driver);
        return true;
    }

    public void Remove(uint clientId)
    {
        if (_drivers.Remove(clientId, out var driver))
            Drop(driver);
    }

    /// <summary>Takes the order (if any) off the car and back to the pool; a stop in progress starts over.</summary>
    public void Drop(CityDriver driver)
    {
        driver.Hold = 0;
        driver.HoldId = 0;
        if (driver.Order is not { } order)
            return;
        driver.Order = null;
        driver.Dirty = true;
        Orders.Return(order);
    }

    /// <summary>The car goes to the stadium: out of the city until <see cref="Unpark"/>.</summary>
    public void Park(CityDriver driver)
    {
        Drop(driver);
        driver.Away = true;
        driver.Keys = 0;
        driver.Speed = driver.Slip = 0;
        driver.Dirty = true;
    }

    /// <summary>Back from the stadium: out of its gate, on the first free spot along the street.</summary>
    public void Unpark(CityDriver driver)
    {
        if (!driver.Away)
            return;
        var (x, z, heading) = CityMap.StadiumExit;
        driver.Away = false;
        foreach (var offset in (ReadOnlySpan<float>)[0, -5, 5, -10, 10, -15, 15])
        {
            if (Penetration(x + offset, z, driver) > 0)
                continue;
            x += offset;
            break;
        }
        driver.X = x;
        driver.Z = z;
        driver.Heading = heading;
        driver.Speed = driver.Slip = 0;
        driver.Keys = 0;
        driver.Dirty = true;
    }

    public static bool AtStadium(CityDriver driver) =>
        !driver.Away && CityMap.InStadiumZone(driver.X, driver.Z) && driver.Velocity < GarageSpeed;

    public void Tick(float dt)
    {
        foreach (var driver in _drivers.Values)
            if (!driver.Away)
                Drive(driver, dt);

        _bodies.Clear();
        _obstacles.Clear();
        foreach (var driver in _drivers.Values)
        {
            if (driver.Away)
                continue;
            _bodies.Add(driver);
            _obstacles.Add(new CityObstacle(driver.X, driver.Z, CityMap.CarRadius));
        }
        foreach (var walker in Walkers.Walkers)
            _obstacles.Add(CityWalkers.Obstacle(walker));
        Traffic.Tick(dt, _obstacles, _bodies.Count);
        Walkers.Tick(dt, _bodies, _knocked);

        Orders.Tick(TimeMs, _drivers.Count);
        foreach (var driver in _drivers.Values)
            if (!driver.Away)
                Serve(driver, dt);
        TimeMs += dt * 1000d;
    }

    /// <summary>The garage and the order: <see cref="CityAction"/>.</summary>
    public void Act(CityDriver driver, byte action, byte car)
    {
        if (action == CityAction.CancelOrder)
        {
            if (driver.Order is not { } order)
                return;
            Drop(driver);
            driver.CooldownUntilMs = TimeMs + CancelCooldownMs;
            Notice?.Invoke(driver, CityNotice.OrderCancelled, 0, order.Kind);
            return;
        }
        if (action == CityAction.Evacuate)
        {
            Evacuate(driver);
            return;
        }
        if (action is not (CityAction.Buy or CityAction.Select or CityAction.Repair))
            return;
        if (!InGarage(driver))
        {
            Notice?.Invoke(driver, CityNotice.NotInGarage, 0, 0);
            return;
        }

        var profile = driver.Profile;
        switch (action)
        {
            case CityAction.Buy when car < _cars.Count && !profile.Owns(car):
                var price = _cars[car].Price;
                if (profile.Money < price)
                {
                    Notice?.Invoke(driver, CityNotice.NotEnoughMoney, price, car);
                    return;
                }
                profile.Money -= price;
                profile.Owned |= (byte)(1 << car);
                profile.Revision++;
                Notice?.Invoke(driver, CityNotice.Bought, price, car);
                break;
            // The model changes where the car stands (every car is the same size); the order stays.
            case CityAction.Select when car < _cars.Count && profile.Owns(car) && profile.Selected != car:
                profile.Selected = car;
                profile.Revision++;
                Notice?.Invoke(driver, CityNotice.Selected, 0, car);
                break;
            case CityAction.Repair:
                Repair(driver);
                break;
        }
    }

    /// <summary>
    /// A wrecked car out of the garage is towed there: onto the garage's pad (the first free spot
    /// along it, so the garage opens and it can be repaired at once), the order (if any) back to
    /// the pool. Crawling across the city at the wreck's speed was no fun.
    /// </summary>
    private void Evacuate(CityDriver driver)
    {
        if (driver.Away || driver.Damage < 100 || CityMap.InGarageZone(driver.X, driver.Z))
            return;
        var (minX, maxX, minZ, maxZ) = CityMap.Garage;
        var (cx, cz) = ((minX + maxX) / 2, (minZ + maxZ) / 2);
        foreach (var offset in (ReadOnlySpan<float>)[0, -5, 5, -8, 8])
        {
            var (x, z) = (cx + offset, cz);
            if (Penetration(x, z, driver) > 0)
                continue;
            var cargo = driver.Order?.Kind ?? 0;
            Drop(driver);
            var price = EvacuationPrice(driver.Profile.Money);
            driver.Profile.Money -= price;
            driver.Profile.Revision++;
            driver.X = x;
            driver.Z = z;
            driver.Heading = MathF.PI / 2;
            driver.Speed = driver.Slip = 0;
            driver.Dirty = true;
            Notice?.Invoke(driver, CityNotice.Evacuated, price, cargo);
            return;
        }
    }

    public static bool InGarage(CityDriver driver) =>
        CityMap.InGarageZone(driver.X, driver.Z) && driver.Velocity < GarageSpeed;

    private void Repair(CityDriver driver)
    {
        var profile = driver.Profile;
        var model = profile.Selected;
        var rate = _cars[model].RepairPerPercent;
        int damage = profile.Damage[model];
        if (damage == 0)
            return;

        // As much as the money covers; whole percents only.
        var paidFor = rate > 0 ? Math.Min(damage, profile.Money / rate) : damage;
        var cost = paidFor * rate;
        var free = model == 0 && damage - paidFor > FreeRepairTo ? damage - paidFor - FreeRepairTo : 0;
        if (paidFor == 0 && free == 0)
        {
            Notice?.Invoke(driver, CityNotice.NotEnoughMoney, damage * rate, model);
            return;
        }
        profile.Money -= cost;
        profile.Damage[model] = (byte)(damage - paidFor - free);
        profile.Revision++;
        if (paidFor > 0)
            Notice?.Invoke(driver, CityNotice.Repaired, cost, model);
        if (free > 0)
            Notice?.Invoke(driver, CityNotice.FreeRepair, free, model);
    }

    private void Drive(CityDriver driver, float dt)
    {
        var spec = _cars[driver.Model];
        _stepping = driver;
        var impact = CityPhysics.Step(driver, driver.Keys, dt, _cars, spec, driver.Damage, _depth);
        _stepping = null;
        if (impact <= 0)
            return;
        var profile = driver.Profile;
        int before = profile.Damage[profile.Selected];
        var after = Math.Min(100, before + CityPhysics.Damage(impact, spec));
        // What the car really took: the last percents before a wreck may be fewer than the hit's.
        var added = after - before;
        if (added <= 0)
            return;
        profile.Damage[profile.Selected] = (byte)after;
        profile.Revision++;
        if (added >= NoticeableDamage)
        {
            Notice?.Invoke(driver, CityNotice.Crash, added, profile.Selected);
            profile.Streak = 0;
            if (driver.Order is { } order)
            {
                order.Damaged = true;
                Spoil(order, order.Kind == CityOrder.Passenger ? 10 : 15);
            }
            driver.Dirty = true;
        }
        if (after >= 100)
            Notice?.Invoke(driver, CityNotice.Wrecked, 0, profile.Selected);
    }

    private void Knocked(CityDriver driver)
    {
        var profile = driver.Profile;
        var fine = Math.Min(PedestrianFine, profile.Money);
        if (fine > 0)
        {
            profile.Money -= fine;
            profile.Revision++;
        }
        // A passenger sees it all.
        if (driver.Order is { Kind: CityOrder.Passenger } order)
        {
            Spoil(order, 10);
            driver.Dirty = true;
        }
        Notice?.Invoke(driver, CityNotice.PedestrianFine, fine, 0);
    }

    private static void Spoil(CityOrder order, int percent) =>
        order.Quality = Math.Max(CityOrders.MinQuality, order.Quality - percent);

    /// <summary>Taking and delivering: stop (nearly) next to the spot and stay for a moment.</summary>
    private void Serve(CityDriver driver, float dt)
    {
        var slow = driver.Velocity < PickupSpeed;
        if (driver.Order is { } carried)
        {
            if (!slow || !Near(driver, carried.ToX, carried.ToZ))
            {
                driver.Hold = 0;
                return;
            }
            if ((driver.Hold += dt) < PickupSeconds)
                return;
            driver.Hold = 0;
            Deliver(driver, carried);
            return;
        }

        CityOrder? nearest = null;
        var best = float.MaxValue;
        if (slow && TimeMs >= driver.CooldownUntilMs)
        {
            var free = Orders.Free;
            for (var i = 0; i < free.Count; i++)
            {
                var order = free[i];
                var distance = Distance(driver, order.X, order.Z);
                if (distance <= PickupRadius && distance < best)
                {
                    best = distance;
                    nearest = order;
                }
            }
        }
        if (nearest == null || nearest.Id != driver.HoldId)
        {
            driver.HoldId = nearest?.Id ?? 0;
            driver.Hold = 0;
            return;
        }
        if ((driver.Hold += dt) < PickupSeconds)
            return;
        driver.Hold = 0;
        driver.HoldId = 0;
        Orders.Take(nearest, TimeMs, _cars[driver.Model]);
        driver.Order = nearest;
        driver.Dirty = true;
        Notice?.Invoke(driver, CityNotice.OrderTaken, nearest.Reward, nearest.Kind);
    }

    private void Deliver(CityDriver driver, CityOrder order)
    {
        var profile = driver.Profile;
        var elapsed = TimeMs - order.TakenMs;
        var paid = CityOrders.Pay(order, profile.Streak, elapsed);
        Orders.Complete(order);
        profile.Money += paid;
        profile.Earned += paid;
        profile.Deliveries++;
        profile.Streak = order.Damaged ? 0 : Math.Min(byte.MaxValue, profile.Streak + 1);
        profile.Revision++;
        driver.Order = null;
        driver.Dirty = true;
        var late = elapsed > order.LimitSeconds * 1000d;
        var tipped = elapsed <= order.LimitSeconds * 1000d * CityOrders.TipShare;
        Notice?.Invoke(driver, late ? CityNotice.DeliveredLate : CityNotice.Delivered,
            paid, (byte)(order.Kind | (tipped ? CityNotice.TipFlag : 0)));
        Delivered?.Invoke(driver);
    }

    private static bool Near(CityDriver driver, float x, float z) => Distance(driver, x, z) <= PickupRadius;

    private static float Distance(CityDriver driver, float x, float z) =>
        MathF.Sqrt((driver.X - x) * (driver.X - x) + (driver.Z - z) * (driver.Z - z));

    /// <summary>The lowest paint no car in the city has: every driver gets a colour of their own.</summary>
    private byte FreeColor()
    {
        var used = 0;
        foreach (var other in _drivers.Values)
            used |= 1 << other.Color;
        for (byte color = 0; color < Capacity; color++)
            if ((used & (1 << color)) == 0)
                return color;
        return 0;
    }

    /// <summary>How deep a car at (x, z) would be in the limit, an obstacle, another car or solid traffic; ≤ 0 = free.</summary>
    public float Penetration(float x, float z, CityDriver? self)
    {
        var depth = CityMap.Penetration(x, z);
        foreach (var other in _drivers.Values)
            if (other != self && !other.Away)
                depth = MathF.Max(depth, Overlap(x, z, other.X, other.Z));
        var traffic = Traffic.Cars;
        for (var i = 0; i < traffic.Count; i++)
            if (!traffic[i].Ghost)
                depth = MathF.Max(depth, Overlap(x, z, traffic[i].X, traffic[i].Z));
        return depth;
    }

    private static float Overlap(float x, float z, float ox, float oz) =>
        2 * CityMap.CarRadius - MathF.Sqrt((x - ox) * (x - ox) + (z - oz) * (z - oz));
}

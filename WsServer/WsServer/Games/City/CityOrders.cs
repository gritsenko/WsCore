namespace WsServer.Games;

/// <summary>A fare: somebody (1) or something (2) to take from one curb to another.</summary>
public sealed class CityOrder
{
    public const byte Passenger = 1, Parcel = 2;

    public uint Id;
    public byte Kind;
    public float X, Z;
    public float ToX, ToZ;
    /// <summary>The fare before the car's rate, quality, the streak and the clock.</summary>
    public float Fare;
    /// <summary>Seconds allowed from taking it.</summary>
    public float LimitSeconds;
    // While somebody carries it:
    public double TakenMs;
    /// <summary>
    /// The rate of the car that picked it up. Fixed then: changing cars at the drop-off does
    /// not turn a sports car's parcel into a van's.
    /// </summary>
    public float Rate = 1;
    /// <summary>40..100 %: every damaging hit on the way costs some.</summary>
    public int Quality = 100;
    public bool Damaged;

    public int Reward => (int)MathF.Round(Fare, MidpointRounding.AwayFromZero);
    public double DeadlineMs => TakenMs + LimitSeconds * 1000d;
    public double TipMs => TakenMs + LimitSeconds * 1000d * CityOrders.TipShare;
}

/// <summary>
/// The shared pool of free orders. An order knows its destination from the start (the
/// label shows the fare before anybody takes it); a taken one leaves the pool and another
/// appears somewhere else a few seconds later. Tick thread only.
/// </summary>
public sealed class CityOrders
{
    public const int MaxFree = 16;
    public const float MinTrip = 40;
    public const float TipShare = 0.7f;
    public const int MinQuality = 40;
    public const int MaxStreak = 10;
    /// <summary>Free pickups keep this far apart, so two labels never sit on each other.</summary>
    private const float Spread = 12;

    /// <summary>Every place an order may start or end: the curb side of a sidewalk, clear of trees, lamps and walls.</summary>
    public static readonly IReadOnlyList<(float X, float Z)> Spots = BuildSpots();

    private readonly Random _random;
    private readonly List<CityOrder> _free = new();
    private readonly List<double> _due = new();
    /// <summary>Orders somebody carries: their pickup places stay taken until they are done.</summary>
    private readonly List<CityOrder> _carried = new();
    private int _drivers;
    private uint _nextId;
    private bool _opened;

    public IReadOnlyList<CityOrder> Free => _free;

    public CityOrders(Random random) => _random = random;

    public static int Target(int drivers) => Math.Min(MaxFree, 4 + 2 * drivers);

    /// <summary>Keeps the pool at its size for that many drivers: the first fill at once, later ones after 3–8 s.</summary>
    public void Tick(double nowMs, int drivers)
    {
        _drivers = drivers;
        Trim(); // drivers left: the pool shrinks with them
        while (_free.Count + _due.Count < Target(drivers))
            _due.Add(_opened ? nowMs + 3000 + _random.NextDouble() * 5000 : nowMs);
        _opened = true;
        for (var i = _due.Count - 1; i >= 0; i--)
        {
            if (_due[i] > nowMs)
                continue;
            _due.RemoveAt(i);
            if (Create() is { } order)
                _free.Add(order);
        }
    }

    /// <summary>Somebody took it: it is theirs until delivered or cancelled.</summary>
    public void Take(CityOrder order, double nowMs, CityCar car)
    {
        _free.Remove(order);
        _carried.Add(order);
        order.TakenMs = nowMs;
        order.Quality = 100;
        order.Damaged = false;
        order.Rate = order.Kind == CityOrder.Parcel ? car.ParcelRate : car.PassengerRate;
    }

    /// <summary>Delivered: gone for good.</summary>
    public void Complete(CityOrder order) => _carried.Remove(order);

    /// <summary>
    /// A cancelled order goes back as it was (same place, same fare) — in place of its
    /// replacement: one still to come is called off, one already there is taken away.
    /// </summary>
    public void Return(CityOrder order)
    {
        if (!_carried.Remove(order))
            return;
        _free.Insert(0, order);
        Trim();
    }

    /// <summary>Never more than the pool's size: pending ones go first, then the newest free ones.</summary>
    private void Trim()
    {
        var target = Target(_drivers);
        while (_free.Count + _due.Count > target && _due.Count > 0)
            _due.RemoveAt(_due.Count - 1);
        while (_free.Count > target)
            _free.RemoveAt(_free.Count - 1);
    }

    /// <summary>
    /// What delivering pays: fare × the car's rate × quality × the streak (+5 % per clean
    /// delivery in a row, up to +50 %), then +30 % inside the tip window or −50 % when late.
    /// </summary>
    public static int Pay(CityOrder order, int streak, double elapsedMs)
    {
        var late = elapsedMs > order.LimitSeconds * 1000d;
        var tip = elapsedMs <= order.LimitSeconds * 1000d * TipShare;
        return (int)Math.Round(Base(order, streak) * (late ? 0.5 : tip ? 1.3 : 1), MidpointRounding.AwayFromZero);
    }

    /// <summary>The same without the clock (what the HUD shows while driving).</summary>
    public static int PayNow(CityOrder order, int streak) =>
        (int)Math.Round(Base(order, streak), MidpointRounding.AwayFromZero);

    private static double Base(CityOrder order, int streak) =>
        order.Fare * (double)order.Rate * (order.Quality / 100d) * (1 + 0.05 * Math.Min(streak, MaxStreak));

    /// <summary>The heading of somebody standing at a spot and looking at the road.</summary>
    public static float FacingRoad(float x, float z)
    {
        var dx = x - CityMap.NearestRoad(x);
        var dz = z - CityMap.NearestRoad(z);
        return MathF.Abs(dx) < MathF.Abs(dz) ? MathF.Atan2(-dx, 0) : MathF.Atan2(0, dz);
    }

    private CityOrder? Create()
    {
        // A few tries are plenty: there are far more spots than orders.
        for (var attempt = 0; attempt < 40; attempt++)
        {
            var pickup = Spots[_random.Next(Spots.Count)];
            if (Crowded(_free, pickup.X, pickup.Z) || Crowded(_carried, pickup.X, pickup.Z))
                continue;
            var drop = Spots[_random.Next(Spots.Count)];
            var trip = MathF.Abs(drop.X - pickup.X) + MathF.Abs(drop.Z - pickup.Z);
            if (trip < MinTrip)
                continue;
            var passengers = _free.Count(o => o.Kind == CityOrder.Passenger);
            var parcels = _free.Count - passengers;
            return new CityOrder
            {
                Id = ++_nextId,
                // About half of each.
                Kind = passengers < parcels ? CityOrder.Passenger
                    : parcels < passengers ? CityOrder.Parcel
                    : _random.Next(2) == 0 ? CityOrder.Passenger : CityOrder.Parcel,
                X = pickup.X,
                Z = pickup.Z,
                ToX = drop.X,
                ToZ = drop.Z,
                Fare = 20 + 0.5f * trip,
                LimitSeconds = trip / 12 + 8,
            };
        }
        return null;
    }

    private static bool Crowded(List<CityOrder> orders, float x, float z)
    {
        for (var i = 0; i < orders.Count; i++)
            if (MathF.Abs(orders[i].X - x) + MathF.Abs(orders[i].Z - z) < Spread)
                return true;
        return false;
    }

    private static List<(float X, float Z)> BuildSpots()
    {
        // At the sidewalk's edge, between the outermost axes.
        var curb = CityMap.RoadHalf + 0.8f;
        var spots = new List<(float X, float Z)>();
        var axes = CityMap.RoadCenters;
        foreach (var axis in axes)
        {
            foreach (var side in new[] { -curb, curb })
            {
                for (var along = axes[0]; along <= axes[^1]; along += 3)
                {
                    // Not at an intersection: the corner belongs to the crossings.
                    if (axes.Any(node => MathF.Abs(along - node) < CityMap.RoadHalf + 5))
                        continue;
                    Add(along, axis + side);
                    Add(axis + side, along);
                }
            }
        }
        return spots;

        void Add(float x, float z)
        {
            // Not in front of the garage (stopping there is for the garage), not in a tree or a lamp.
            var (minX, maxX, minZ, maxZ) = CityMap.Garage;
            var garage = x > minX - 4 && x < maxX + 4 && z > minZ - 3 && z < maxZ + 9;
            if (!garage && CityMap.Clearance(x, z) >= 1)
                spots.Add((x, z));
        }
    }
}

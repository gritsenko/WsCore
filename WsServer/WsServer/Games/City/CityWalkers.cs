namespace WsServer.Games;

/// <summary>
/// Pedestrians: they walk the sidewalks round the blocks between the road axes and now and
/// then cross to the next block at a corner. Not an obstacle for the driving physics — a fast car
/// knocks one down (the driver is fined once per fall), from a slow one they jump aside.
/// Tick thread only; all randomness comes from the given <see cref="Random"/>.
/// </summary>
public sealed class CityWalkers
{
    public const int DefaultCount = 20;
    public const byte Walking = 0, Standing = 1, Down = 2, WaitingForTaxi = 3;
    public const float WalkSpeed = 1.4f;
    /// <summary>A car's centre this close touches a pedestrian.</summary>
    public const float HitRadius = 1.9f;
    /// <summary>Faster than this knocks down; slower, the pedestrian gets out of the way.</summary>
    public const float HitSpeed = 8;
    public const float DownSeconds = 3;
    /// <summary>The sidewalk's line, from the road's axis: the inner part of the sidewalk.</summary>
    public static readonly float Sidewalk = CityMap.RoadHalf + CityMap.Sidewalk * 0.75f;
    /// <summary>Blocks along each axis: the gaps between the road axes.</summary>
    public static readonly int Blocks = CityMap.RoadCenters.Count - 1;
    private const float CrossChance = 0.25f;
    private const float Radius = 0.4f;

    /// <summary>
    /// A corner of a block's sidewalk: which block (0 … <see cref="Blocks"/> − 1 on each
    /// axis) and which of its corners (on the side of the higher axis or the lower one).
    /// </summary>
    internal readonly record struct Corner(int BlockX, int BlockZ, bool HighX, bool HighZ)
    {
        public float X => Line(BlockX, HighX);
        public float Z => Line(BlockZ, HighZ);

        private static float Line(int block, bool high) =>
            high ? CityMap.RoadCenters[block + 1] - Sidewalk : CityMap.RoadCenters[block] + Sidewalk;
    }

    public sealed class Walker
    {
        public ushort Id;
        public float X, Z, Heading;
        public byte State;
        public byte Look;
        internal Corner From, To;
        internal float Timer;
        internal bool Crossing;
    }

    private readonly Random _random;
    private readonly List<Walker> _walkers = new();

    public IReadOnlyList<Walker> Walkers => _walkers;

    public CityWalkers(Random random, int count = DefaultCount)
    {
        _random = random;
        for (var i = 0; i < count; i++)
        {
            var start = new Corner(random.Next(Blocks), random.Next(Blocks), random.Next(2) == 0, random.Next(2) == 0);
            var end = random.Next(2) == 0 ? start with { HighX = !start.HighX } : start with { HighZ = !start.HighZ };
            var t = (float)random.NextDouble();
            var walker = new Walker
            {
                Id = (ushort)i,
                Look = (byte)random.Next(256),
                From = start,
                To = end,
                X = start.X + (end.X - start.X) * t,
                Z = start.Z + (end.Z - start.Z) * t,
            };
            Face(walker);
            _walkers.Add(walker);
        }
    }

    /// <summary>Whether this pedestrian is where a car can run into them (traffic brakes for these).</summary>
    public static bool OnTheWay(Walker walker) => walker.State != WaitingForTaxi;

    public static CityObstacle Obstacle(Walker walker) => new(walker.X, walker.Z, Radius);

    /// <summary>
    /// Moves every pedestrian one step; <paramref name="knocked"/> is called once for each
    /// one a car has just knocked down.
    /// </summary>
    public void Tick(float dt, IReadOnlyList<CarBody> cars, Action<Walker, CarBody>? knocked)
    {
        for (var w = 0; w < _walkers.Count; w++)
        {
            var walker = _walkers[w];
            if (walker.State == Down)
            {
                // Gets up, stands for a moment (the page shakes a fist), walks on.
                if ((walker.Timer -= dt) <= 0)
                {
                    walker.State = Standing;
                    walker.Timer = 1.5f;
                }
                continue;
            }

            var hit = false;
            for (var c = 0; c < cars.Count; c++)
            {
                var car = cars[c];
                var dx = walker.X - car.X;
                var dz = walker.Z - car.Z;
                var distance = MathF.Sqrt(dx * dx + dz * dz);
                if (distance >= HitRadius)
                    continue;
                var speed = MathF.Abs(car.Speed);
                if (speed > HitSpeed)
                {
                    walker.State = Down;
                    walker.Timer = DownSeconds;
                    knocked?.Invoke(walker, car);
                    hit = true;
                    break;
                }
                // A parked car is simply walked past: only a moving one makes them jump.
                if (speed > 0.5f && distance > 0.01f)
                {
                    walker.X = car.X + dx / distance * HitRadius;
                    walker.Z = car.Z + dz / distance * HitRadius;
                }
            }
            if (hit)
                continue;

            if (walker.State == Standing)
            {
                if ((walker.Timer -= dt) > 0)
                    continue;
                walker.State = Walking;
            }

            var tx = walker.To.X - walker.X;
            var tz = walker.To.Z - walker.Z;
            var left = MathF.Sqrt(tx * tx + tz * tz);
            var step = WalkSpeed * dt;
            if (left > step)
            {
                walker.X += tx / left * step;
                walker.Z += tz / left * step;
                walker.Heading = MathF.Atan2(tx, -tz);
                continue;
            }
            walker.X = walker.To.X;
            walker.Z = walker.To.Z;
            Turn(walker);
        }
    }

    /// <summary>At a corner: on round the block, or (sometimes) over the road to the next block.</summary>
    private void Turn(Walker walker)
    {
        var at = walker.To;
        Span<Corner> round = stackalloc Corner[2];
        Span<Corner> over = stackalloc Corner[2];
        int rounds = 0, overs = 0;
        var alongX = at with { HighX = !at.HighX };
        var alongZ = at with { HighZ = !at.HighZ };
        if (alongX != walker.From)
            round[rounds++] = alongX;
        if (alongZ != walker.From)
            round[rounds++] = alongZ;
        // Only the inner roads are crossed: to the facing corner of the next block, if any.
        var nextX = at.BlockX + (at.HighX ? 1 : -1);
        var nextZ = at.BlockZ + (at.HighZ ? 1 : -1);
        var acrossX = at with { BlockX = nextX, HighX = !at.HighX };
        var acrossZ = at with { BlockZ = nextZ, HighZ = !at.HighZ };
        if (nextX >= 0 && nextX < Blocks && acrossX != walker.From)
            over[overs++] = acrossX;
        if (nextZ >= 0 && nextZ < Blocks && acrossZ != walker.From)
            over[overs++] = acrossZ;

        walker.From = at;
        walker.Crossing = overs > 0 && _random.NextDouble() < CrossChance;
        if (walker.Crossing)
        {
            walker.To = over[_random.Next(overs)];
            // Looks before stepping onto the road.
            walker.State = Standing;
            walker.Timer = 1 + (float)_random.NextDouble() * 1.5f;
        }
        else
        {
            walker.To = round[_random.Next(rounds)];
        }
        Face(walker);
    }

    private static void Face(Walker walker) =>
        walker.Heading = MathF.Atan2(walker.To.X - walker.X, -(walker.To.Z - walker.Z));
}

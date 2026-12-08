using System.Numerics;

namespace WsServer.Games;

/// <summary>Something traffic brakes for: a player's car, a pedestrian.</summary>
public readonly record struct CityObstacle(float X, float Z, float Radius);

/// <summary>
/// The city's own cars. Right-hand traffic on the road grid (a node per pair of
/// <see cref="CityMap.RoadCenters"/>): the middle of the right-hand lane, a curve through
/// each intersection. The street in front of the garage
/// has no traffic, which makes its far corner a dead end — cars turn round inside it.
/// Tick thread only; all randomness comes from the given <see cref="Random"/>.
/// </summary>
public sealed class CityTraffic
{
    public const int DefaultCount = 12;
    public const float CruiseSpeed = 11;
    /// <summary>The lane's line: the middle of the road's right half.</summary>
    private static readonly float Lane = CityMap.RoadHalf / 2;
    private static readonly int Nodes = CityMap.RoadCenters.Count;
    private const float Acceleration = 8;
    private const float Braking = 30;
    /// <summary>The corridor ahead a car brakes for: this long beyond its bumper…</summary>
    private const float LookAhead = 7;
    /// <summary>…and this wide.</summary>
    private const float CorridorWidth = 2.2f;
    /// <summary>The gap it stops at.</summary>
    private const float StopGap = 2;
    private const float StuckSeconds = 8;

    public sealed class Npc
    {
        public ushort Id;
        public float X, Z, Heading, Speed;
        public byte Color;
        /// <summary>Stuck too long: drives through everything until nothing overlaps it.</summary>
        public bool Ghost;
        internal Vector2[] Path = [];
        internal float PathLength;
        internal float Along;
        /// <summary>The node the current piece leads to (a street) or passes through (a curve).</summary>
        internal (int X, int Z) Node;
        /// <summary>The direction of travel where the current piece ends.</summary>
        internal (int X, int Z) Dir;
        internal bool InNode;
        internal float Stuck;
    }

    private readonly Random _random;
    private readonly List<Npc> _cars = new();
    /// <summary>
    /// Who is inside each intersection: one car at a time, the next waits at its edge — the
    /// straight corridor a car brakes for does not see one coming round the corner.
    /// </summary>
    private readonly Dictionary<(int X, int Z), Npc> _inside = new();

    public IReadOnlyList<Npc> Cars => _cars;

    public CityTraffic(Random random, int count = DefaultCount)
    {
        _random = random;
        var streets = new List<((int X, int Z) Node, (int X, int Z) Dir)>();
        for (var x = 0; x < Nodes; x++)
            for (var z = 0; z < Nodes; z++)
                foreach (var dir in Directions)
                    if (Open((x, z), dir))
                        streets.Add(((x, z), dir));
        for (var i = 0; i < count && streets.Count > 0; i++)
        {
            var pick = random.Next(streets.Count);
            var (node, dir) = streets[pick];
            streets.RemoveAt(pick); // one car per street and direction: nobody starts inside another
            var car = new Npc
            {
                Id = (ushort)i,
                Color = (byte)random.Next(16),
                Speed = CruiseSpeed,
                Path = Street(node, dir),
                Node = (node.X + dir.X, node.Z + dir.Z),
                Dir = dir,
            };
            car.PathLength = Length(car.Path);
            car.Along = (float)random.NextDouble() * car.PathLength * 0.7f; // not yet at the intersection
            Place(car);
            _cars.Add(car);
        }
    }

    private static readonly (int X, int Z)[] Directions = [(1, 0), (-1, 0), (0, 1), (0, -1)];

    /// <summary>Whether traffic may leave the node that way: inside the grid and not along the garage street.</summary>
    public static bool Open((int X, int Z) node, (int X, int Z) dir)
    {
        var to = (X: node.X + dir.X, Z: node.Z + dir.Z);
        if (to.X < 0 || to.Z < 0 || to.X >= Nodes || to.Z >= Nodes)
            return false;
        return !(node.Z == to.Z && IsGarageStreet(node, to));
    }

    /// <summary>The street between two neighbouring nodes on one row that the garage zone is on.</summary>
    private static bool IsGarageStreet((int X, int Z) a, (int X, int Z) b)
    {
        var (minX, maxX, minZ, maxZ) = CityMap.Garage;
        var road = CityMap.RoadCenters[a.Z];
        var from = CityMap.RoadCenters[Math.Min(a.X, b.X)];
        var to = CityMap.RoadCenters[Math.Max(a.X, b.X)];
        return minX > from && maxX < to && maxZ > road - CityMap.RoadHalf && minZ < road + CityMap.RoadHalf;
    }

    /// <summary>
    /// Moves every car one step. <paramref name="others"/> are the players' cars and the
    /// pedestrians; <paramref name="solid"/> of them (the first ones) are cars a ghost must
    /// be clear of before it becomes solid again.
    /// </summary>
    public void Tick(float dt, IReadOnlyList<CityObstacle> others, int solid)
    {
        for (var index = 0; index < _cars.Count; index++)
        {
            var car = _cars[index];
            var forward = new Vector2(MathF.Sin(car.Heading), -MathF.Cos(car.Heading));
            var gap = float.MaxValue;
            for (var i = 0; i < others.Count; i++)
                gap = MathF.Min(gap, Gap(car, forward, others[i].X, others[i].Z, others[i].Radius));
            for (var i = 0; i < _cars.Count; i++)
                if (i != index && !_cars[i].Ghost)
                    gap = MathF.Min(gap, Gap(car, forward, _cars[i].X, _cars[i].Z, CityMap.CarRadius));
            // An intersection is taken on the approach, from braking distance: whoever comes
            // second still has room to stop short of its edge (a car turning inside swings
            // close to the line).
            var remaining = car.PathLength - car.Along;
            var near = car.InNode || remaining < LookAhead;
            if (near && !car.Ghost)
                _inside.TryAdd(car.Node, car);
            if (!car.InNode && Taken(car))
                gap = MathF.Min(gap, remaining);
            if (car.Ghost)
            {
                // Solid again only once it is through: nothing under it, nothing ahead (else it
                // would stop behind the same car for another 8 s), and not inside somebody
                // else's intersection.
                if (gap >= LookAhead && Clear(car, others, solid) && !(near && Taken(car)))
                {
                    car.Ghost = false;
                    if (near)
                        _inside.TryAdd(car.Node, car);
                }
                gap = float.MaxValue;
            }

            var blocked = gap < LookAhead;
            var target = blocked ? CruiseSpeed * Math.Clamp((gap - StopGap) / (LookAhead - StopGap), 0, 1) : CruiseSpeed;
            car.Speed += Math.Clamp(target - car.Speed, -Braking * dt, Acceleration * dt);
            if (blocked && car.Speed < 0.5f)
            {
                car.Stuck += dt;
                if (car.Stuck > StuckSeconds)
                {
                    car.Ghost = true;
                    car.Stuck = 0;
                }
            }
            else if (!blocked || car.Speed > 2)
            {
                car.Stuck = 0;
            }

            car.Along += car.Speed * dt;
            while (car.Along >= car.PathLength)
            {
                if (!car.InNode && !car.Ghost && Taken(car))
                {
                    // Braking should have stopped it short of the line; this makes it certain.
                    car.Along = car.PathLength - 0.01f;
                    car.Speed = 0;
                    break;
                }
                car.Along -= car.PathLength;
                NextPiece(car);
            }
            Place(car);
        }
    }

    /// <summary>The free distance to the other thing if it is in the car's corridor, else "nothing ahead".</summary>
    private static float Gap(Npc car, Vector2 forward, float x, float z, float radius)
    {
        var to = new Vector2(x - car.X, z - car.Z);
        var ahead = Vector2.Dot(to, forward);
        var aside = MathF.Abs(to.X * forward.Y - to.Y * forward.X);
        if (ahead <= 0 || aside > CorridorWidth / 2 + radius)
            return float.MaxValue;
        return ahead - CityMap.CarRadius - radius;
    }

    private bool Clear(Npc ghost, IReadOnlyList<CityObstacle> others, int solid)
    {
        const float margin = 0.3f;
        for (var i = 0; i < solid; i++)
            if (Vector2.Distance(new(ghost.X, ghost.Z), new(others[i].X, others[i].Z)) < CityMap.CarRadius + others[i].Radius + margin)
                return false;
        foreach (var other in _cars)
            if (other != ghost && !other.Ghost &&
                Vector2.Distance(new(ghost.X, ghost.Z), new(other.X, other.Z)) < 2 * CityMap.CarRadius + margin)
                return false;
        return true;
    }

    private bool Taken(Npc car) => _inside.TryGetValue(car.Node, out var owner) && owner != car;

    private void NextPiece(Npc car)
    {
        if (car.InNode)
        {
            if (_inside.GetValueOrDefault(car.Node) == car)
                _inside.Remove(car.Node);
            car.Path = Street(car.Node, car.Dir);
            car.PathLength = Length(car.Path);
            car.Node = (car.Node.X + car.Dir.X, car.Node.Z + car.Dir.Z);
            car.InNode = false;
            return;
        }

        // A ghost drives through whoever is inside without taking the intersection from them.
        _inside.TryAdd(car.Node, car);

        // Arrived at an intersection: any way on but back; back only out of a dead end.
        Span<(int X, int Z)> ways = stackalloc (int X, int Z)[3];
        var count = 0;
        foreach (var dir in Directions)
            if (dir != (-car.Dir.X, -car.Dir.Z) && Open(car.Node, dir))
                ways[count++] = dir;
        var next = count > 0 ? ways[_random.Next(count)] : (-car.Dir.X, -car.Dir.Z);
        car.Path = Through(car.Node, car.Dir, next);
        car.PathLength = Length(car.Path);
        car.Dir = next;
        car.InNode = true;
    }

    private static Vector2 Centre((int X, int Z) node) => new(CityMap.RoadCenters[node.X], CityMap.RoadCenters[node.Z]);
    private static Vector2 Along((int X, int Z) dir) => new(dir.X, dir.Z);
    /// <summary>To the right of the direction of travel (heading 0 looks along −z, its right is +x).</summary>
    private static Vector2 Right((int X, int Z) dir) => new(-dir.Z, dir.X);

    /// <summary>The lane from one intersection's edge to the next one's.</summary>
    private static Vector2[] Street((int X, int Z) from, (int X, int Z) dir)
    {
        var lane = Right(dir) * Lane;
        return
        [
            Centre(from) + Along(dir) * CityMap.RoadHalf + lane,
            Centre((from.X + dir.X, from.Z + dir.Z)) - Along(dir) * CityMap.RoadHalf + lane,
        ];
    }

    /// <summary>The way through an intersection: straight on, a Bézier curve, or — turning back — a half circle.</summary>
    private static Vector2[] Through((int X, int Z) node, (int X, int Z) from, (int X, int Z) to)
    {
        const int steps = 16;
        var centre = Centre(node);
        var enter = centre - Along(from) * CityMap.RoadHalf + Right(from) * Lane;
        var leave = centre + Along(to) * CityMap.RoadHalf + Right(to) * Lane;
        if (to == from)
            return [enter, leave];

        var path = new List<Vector2> { enter };
        if (to == (-from.X, -from.Z))
        {
            for (var i = 0; i <= steps; i++)
            {
                var angle = MathF.PI * i / steps;
                path.Add(centre + (Right(from) * MathF.Cos(angle) + Along(from) * MathF.Sin(angle)) * Lane);
            }
        }
        else
        {
            // The lanes' lines meet here; it pulls the curve into the corner.
            var corner = centre + Right(from) * Lane + Right(to) * Lane;
            for (var i = 1; i < steps; i++)
            {
                var t = (float)i / steps;
                path.Add((1 - t) * (1 - t) * enter + 2 * t * (1 - t) * corner + t * t * leave);
            }
        }
        path.Add(leave);
        return [.. path];
    }

    private static float Length(Vector2[] path)
    {
        var length = 0f;
        for (var i = 1; i < path.Length; i++)
            length += Vector2.Distance(path[i - 1], path[i]);
        return length;
    }

    private static void Place(Npc car)
    {
        var left = car.Along;
        for (var i = 1; i < car.Path.Length; i++)
        {
            var step = car.Path[i] - car.Path[i - 1];
            var length = step.Length();
            if (left > length && i < car.Path.Length - 1)
            {
                left -= length;
                continue;
            }
            var at = car.Path[i - 1] + step * (length > 0 ? MathF.Min(1, left / length) : 0);
            car.X = at.X;
            car.Z = at.Y;
            if (length > 0)
                car.Heading = MathF.Atan2(step.X, -step.Y);
            return;
        }
    }
}

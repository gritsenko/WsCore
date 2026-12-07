namespace WsServer.Games.Mechs;

/// <summary>
/// Paths around the arena's obstacles: A* over a grid of 2 × 2 cells (a cell is open when the
/// largest mech fits at its centre), then shortened wherever a straight walk is clear.
/// </summary>
public sealed class MechNav
{
    public const float Cell = 2;
    private static readonly Dictionary<MechMap, MechNav> Cache = new();
    private readonly MechMap _map;
    private readonly int _size;
    private readonly float _origin;
    private readonly bool[] _open;
    private readonly float _clearance;

    private MechNav(MechMap map, float clearance)
    {
        _map = map;
        _clearance = clearance;
        _size = (int)MathF.Ceiling(map.Limit * 2 / Cell);
        _origin = -_size * Cell / 2;
        _open = new bool[_size * _size];
        for (var z = 0; z < _size; z++)
            for (var x = 0; x < _size; x++)
                _open[z * _size + x] = map.IsFree(Center(x), Center(z), clearance);
    }

    public static MechNav For(MechMap map)
    {
        lock (Cache)
        {
            if (!Cache.TryGetValue(map, out var nav))
                Cache[map] = nav = new MechNav(map, 1.9f);
            return nav;
        }
    }

    private float Center(int i) => _origin + (i + 0.5f) * Cell;
    private int CellOf(float v) => Math.Clamp((int)MathF.Floor((v - _origin) / Cell), 0, _size - 1);

    public bool IsOpen(float x, float z) => _open[CellOf(z) * _size + CellOf(x)];

    /// <summary>Waypoints from (sx, sz) to (gx, gz), the goal last; empty when there is no way.</summary>
    public List<(float X, float Z)> Find(float sx, float sz, float gx, float gz)
    {
        var path = new List<(float X, float Z)>();
        if (_map.Cast(sx, sz, gx, gz, _clearance - 0.4f) >= 1)
        {
            path.Add((gx, gz));
            return path;
        }
        var start = Nearest(CellOf(sx), CellOf(sz));
        var goal = Nearest(CellOf(gx), CellOf(gz));
        if (start < 0 || goal < 0)
            return path;

        var n = _size * _size;
        var cameFrom = new int[n];
        var cost = new float[n];
        Array.Fill(cost, float.MaxValue);
        Array.Fill(cameFrom, -1);
        var open = new PriorityQueue<int, float>();
        cost[start] = 0;
        open.Enqueue(start, 0);
        var gxCell = goal % _size;
        var gzCell = goal / _size;
        while (open.TryDequeue(out var current, out _))
        {
            if (current == goal)
                break;
            var cx = current % _size;
            var cz = current / _size;
            for (var dz = -1; dz <= 1; dz++)
                for (var dx = -1; dx <= 1; dx++)
                {
                    if (dx == 0 && dz == 0)
                        continue;
                    var nx = cx + dx;
                    var nz = cz + dz;
                    if (nx < 0 || nz < 0 || nx >= _size || nz >= _size || !_open[nz * _size + nx])
                        continue;
                    // No cutting corners past a closed cell.
                    if (dx != 0 && dz != 0 && (!_open[cz * _size + nx] || !_open[nz * _size + cx]))
                        continue;
                    var next = nz * _size + nx;
                    var c = cost[current] + (dx != 0 && dz != 0 ? 1.4142f : 1);
                    if (c >= cost[next])
                        continue;
                    cost[next] = c;
                    cameFrom[next] = current;
                    var h = MathF.Sqrt((nx - gxCell) * (nx - gxCell) + (nz - gzCell) * (nz - gzCell));
                    open.Enqueue(next, c + h);
                }
        }
        if (cameFrom[goal] < 0 && goal != start)
            return path;

        var cells = new List<int>();
        for (var c = goal; c >= 0; c = cameFrom[c])
        {
            cells.Add(c);
            if (c == start)
                break;
        }
        cells.Reverse();
        // Keep only the corners a straight walk cannot skip.
        var (fromX, fromZ) = (sx, sz);
        for (var i = 0; i < cells.Count; i++)
        {
            var next = i + 1 < cells.Count ? Point(cells[i + 1]) : (gx, gz);
            if (_map.Cast(fromX, fromZ, next.Item1, next.Item2, _clearance - 0.4f) < 1)
            {
                var corner = Point(cells[i]);
                path.Add(corner);
                (fromX, fromZ) = corner;
            }
        }
        path.Add((gx, gz));
        return path;
    }

    private (float X, float Z) Point(int cell) => (Center(cell % _size), Center(cell / _size));

    private int Nearest(int x, int z)
    {
        for (var r = 0; r < 4; r++)
            for (var dz = -r; dz <= r; dz++)
                for (var dx = -r; dx <= r; dx++)
                {
                    var nx = x + dx;
                    var nz = z + dz;
                    if (nx >= 0 && nz >= 0 && nx < _size && nz < _size && _open[nz * _size + nx])
                        return nz * _size + nx;
                }
        return -1;
    }
}

/// <summary>
/// A bot's mind: picks a target (the nearest it sees, sticking to the one it has), keeps the
/// distance its weapon likes, strafes, walks around obstacles, fetches a kit when hurt, leads
/// its shots with a wandering error, and uses its ability when it makes sense.
/// <para>
/// Against people it plays worse on purpose (bots are there to be beaten): it would rather fight
/// another bot, at most <see cref="MechArena.MaxBotsOnHuman"/> bots go for the same person, it reacts
/// slower, aims wider, leads only part of the way (a strafing player dodges) and fires in volleys
/// with pauses. The arena also scales its damage to people (<see cref="MechArena.BotDamageToHumans"/>).
/// </para>
/// </summary>
internal sealed class MechBrain(int seed)
{
    private const float ThinkInterval = 0.1f;
    private readonly Random _random = new(seed);
    private float _think;
    private byte _target;
    private float _reaction;
    private float _strafe = 1;
    private float _strafeFlip;
    private float _aimError;
    private float _aimErrorTarget;
    private float _aimErrorTimer;
    private List<(float X, float Z)> _path = new();
    private int _pathAt;
    private float _repath;
    private (float X, float Z) _goal = (float.NaN, float.NaN);
    private bool _hasGoal;
    private bool _retreat;
    /// <summary>How much of the target's motion the aim leads by (1 = all of it).</summary>
    private float _leadShare = 1;
    /// <summary>Volleys against a person: fire while it runs, then hold while it runs again.</summary>
    private float _volley;
    private bool _holding;
    private bool _targetHuman;

    /// <summary>Aim errors (radians, the most the wandering error reaches): at a bot, at a person.</summary>
    public const float AimErrorAtBot = 0.12f, AimErrorAtHuman = 0.26f;

    public byte Target => _target;

    public void Think(MechArena arena, Mech bot, float dt)
    {
        if (bot.Dead)
        {
            bot.Fire = bot.Ability = false;
            bot.MoveX = bot.MoveZ = 0;
            if (bot.RespawnIn > 0 && bot.RespawnIn <= dt + 0.001f && _random.NextDouble() < 0.4)
                bot.NextKind = (byte)_random.Next(arena.Rules.Count);
            _target = 0;
            _path.Clear();
            return;
        }

        _reaction -= dt;
        _strafeFlip -= dt;
        _repath -= dt;
        _aimErrorTimer -= dt;
        if (_aimErrorTimer <= 0)
        {
            _aimErrorTimer = 0.3f + (float)_random.NextDouble() * 0.4f;
            var spread = _targetHuman ? AimErrorAtHuman : AimErrorAtBot;
            _aimErrorTarget = ((float)_random.NextDouble() * 2 - 1) * spread;
        }
        _aimError += (_aimErrorTarget - _aimError) * MathF.Min(1, dt * 4);
        _volley -= dt;
        if (_volley <= 0)
        {
            _holding = !_holding;
            _volley = _holding
                ? 0.6f + (float)_random.NextDouble() * 0.7f
                : 1.0f + (float)_random.NextDouble() * 1.2f;
        }

        _think -= dt;
        if (_think <= 0)
        {
            _think = ThinkInterval;
            Decide(arena, bot);
        }

        Steer(bot);
        Aim(arena, bot);
    }

    private void Decide(MechArena arena, Mech bot)
    {
        var spec = bot.Spec;
        var current = arena.Find(_target);
        if (current is { Dead: true })
            current = null;
        Mech? best = null;
        var bestScore = float.MaxValue;
        foreach (var other in arena.Mechs)
        {
            if (other == bot || other.Dead)
                continue;
            var d = MathF.Sqrt(MechArena.Dist2(bot.X, bot.Z, other.X, other.Z));
            var score = d * (arena.Map.LineOfSight(bot.X, bot.Z, other.X, other.Z) ? 0.6f : 1f);
            if (other.Protected > 0)
                score += 30;
            var revenge = other.Id == bot.LastAttacker && arena.Time - bot.LastHitAt < 3;
            if (revenge)
                score *= 0.7f;
            else if (!other.IsBot)
            {
                // A person is a less tempting target, and never one for a whole pack.
                score *= 1.4f;
                if (other.Id != _target && Hunters(arena, bot, other.Id) >= MechArena.MaxBotsOnHuman)
                    score += 1000;
            }
            if (score < bestScore)
            {
                bestScore = score;
                best = other;
            }
        }
        if (best != null && (current == null || best == current ||
                             bestScore < 0.7f * ScoreOf(arena, bot, current)))
        {
            if (best.Id != _target)
            {
                _targetHuman = !best.IsBot;
                _reaction = _targetHuman
                    ? 0.7f + (float)_random.NextDouble() * 0.5f
                    : 0.35f + (float)_random.NextDouble() * 0.25f;
                _leadShare = _targetHuman
                    ? 0.2f + (float)_random.NextDouble() * 0.5f
                    : 0.8f + (float)_random.NextDouble() * 0.2f;
            }
            _target = best.Id;
        }
        else if (best == null)
            _target = 0;

        var target = arena.Find(_target);
        var hurt = bot.Hp < spec.Hp * 0.4f;
        (float X, float Z)? goal = null;
        _retreat = false;
        if (hurt && NearestKit(arena, bot) is { } kit)
            goal = kit;
        else if (target != null)
        {
            var d = MathF.Sqrt(MechArena.Dist2(bot.X, bot.Z, target.X, target.Z));
            var sees = arena.Map.LineOfSight(bot.X, bot.Z, target.X, target.Z);
            var range = spec.Weapon.Range * 0.65f;
            if (!sees || d > range + 3)
                goal = (target.X, target.Z);
            else if (d < range - 4)
                _retreat = true;
        }
        else
            goal = (0, 0);

        if (goal is { } g)
        {
            var moved = !_hasGoal || MechArena.Dist2(g.X, g.Z, _goal.X, _goal.Z) > 16;
            if (moved || _repath <= 0 || _pathAt >= _path.Count)
            {
                _goal = g;
                _hasGoal = true;
                _path = MechNav.For(arena.Map).Find(bot.X, bot.Z, g.X, g.Z);
                _pathAt = 0;
                _repath = 0.6f;
            }
        }
        else
        {
            _hasGoal = false;
            _path.Clear();
        }

        if (_strafeFlip <= 0 || MathF.Sqrt(bot.Vx * bot.Vx + bot.Vz * bot.Vz) < spec.Speed * 0.2f)
        {
            _strafeFlip = 1.2f + (float)_random.NextDouble() * 1.8f;
            _strafe = _random.NextDouble() < 0.5 ? -1 : 1;
        }

        // Abilities.
        var hitLately = arena.Time - bot.LastHitAt;
        bot.Ability = spec.Ability.Kind switch
        {
            "shield" => hitLately < 0.8f && bot.Hp < spec.Hp * 0.85f,
            "repair" => bot.Hp < spec.Hp * 0.3f || (bot.Hp < spec.Hp * 0.55f && hitLately > 2),
            "dash" => hitLately < 0.6f && bot.Hp < spec.Hp * 0.6f,
            _ => false,
        };
    }

    /// <summary>How many other bots are after this mech now.</summary>
    private static int Hunters(MechArena arena, Mech bot, byte id)
    {
        var n = 0;
        foreach (var other in arena.Mechs)
            if (other != bot && other.Brain?.Target == id && !other.Dead)
                n++;
        return n;
    }

    private static float ScoreOf(MechArena arena, Mech bot, Mech other)
    {
        var score = MathF.Sqrt(MechArena.Dist2(bot.X, bot.Z, other.X, other.Z)) *
                    (arena.Map.LineOfSight(bot.X, bot.Z, other.X, other.Z) ? 0.6f : 1f);
        var revenge = other.Id == bot.LastAttacker && arena.Time - bot.LastHitAt < 3;
        return revenge ? score * 0.7f : other.IsBot ? score : score * 1.4f;
    }

    private static (float X, float Z)? NearestKit(MechArena arena, Mech bot)
    {
        (float X, float Z)? best = null;
        var bestD = 30f * 30f;
        for (var i = 0; i < arena.Map.Kits.Length; i++)
        {
            if (arena.KitTimers[i] > 0)
                continue;
            var kit = arena.Map.Kits[i];
            var d = MechArena.Dist2(bot.X, bot.Z, kit.X, kit.Z);
            if (d < bestD)
            {
                bestD = d;
                best = (kit.X, kit.Z);
            }
        }
        return best;
    }

    private void Steer(Mech bot)
    {
        float mx = 0, mz = 0;
        if (_hasGoal && _pathAt < _path.Count)
        {
            var (wx, wz) = _path[_pathAt];
            var dx = wx - bot.X;
            var dz = wz - bot.Z;
            var d = MathF.Sqrt(dx * dx + dz * dz);
            if (d < 1.5f && _pathAt < _path.Count - 1)
                _pathAt++;
            if (d > 0.5f)
            {
                mx = dx / d;
                mz = dz / d;
            }
        }
        else if (_target != 0 && _lastTarget is { } t)
        {
            var dx = t.X - bot.X;
            var dz = t.Z - bot.Z;
            var d = MathF.Max(0.01f, MathF.Sqrt(dx * dx + dz * dz));
            // Around the target, and back when too close.
            mx = -dz / d * _strafe;
            mz = dx / d * _strafe;
            if (_retreat)
            {
                mx -= dx / d;
                mz -= dz / d;
            }
        }
        bot.MoveX = Math.Clamp(mx, -1, 1);
        bot.MoveZ = Math.Clamp(mz, -1, 1);
    }

    private (float X, float Z, float Vx, float Vz)? _lastTarget;

    private void Aim(MechArena arena, Mech bot)
    {
        var target = arena.Find(_target);
        if (target == null || target.Dead)
        {
            _lastTarget = null;
            bot.Fire = false;
            var vx = bot.Vx;
            var vz = bot.Vz;
            if (vx * vx + vz * vz > 1)
                bot.Aim = MathF.Atan2(vx, -vz);
            return;
        }
        _lastTarget = (target.X, target.Z, target.Vx, target.Vz);
        var weapon = bot.Spec.Weapon;
        var dx = target.X - bot.X;
        var dz = target.Z - bot.Z;
        var d = MathF.Sqrt(dx * dx + dz * dz);
        var lead = d / weapon.Speed * _leadShare;
        var ax = target.X + target.Vx * lead - bot.X;
        var az = target.Z + target.Vz * lead - bot.Z;
        bot.Aim = MathF.Atan2(ax, -az) + _aimError;
        var off = MathF.Abs(MathF.IEEERemainder(bot.Aim - bot.Torso, MathF.Tau));
        var tolerance = weapon.Splash > 0 ? 0.25f : 0.15f;
        bot.Fire = _reaction <= 0 && !(_targetHuman && _holding) && target.Protected <= 0 && d < weapon.Range * 0.97f && off < tolerance &&
                   arena.Map.Cast(bot.X, bot.Z, target.X, target.Z, 0.2f) >= 1;
    }
}

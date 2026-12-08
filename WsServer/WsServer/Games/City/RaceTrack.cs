using System.Text.Json;

namespace WsServer.Games;

/// <summary>
/// The stadium's track (Stadium.json, made by tools/city/stadium.mjs and shared with the page's
/// race/Track.ts): a closed centre line sampled every ~2 units from the start line, walls at
/// <see cref="HalfWidth"/> from it. Everything — the walls, a racer's progress round the lap —
/// is measured against the samples, the same way on both sides.
/// </summary>
public sealed class RaceTrack
{
    /// <summary>A search for the nearest stretch starting from a known sample looks this many samples each way.</summary>
    public const int Window = 12;

    public static readonly RaceTrack Default = Load();

    private readonly float[] _x;
    private readonly float[] _z;
    /// <summary>Arc length at each sample (0 at the start line).</summary>
    private readonly float[] _s;

    public float HalfWidth { get; }
    public float Length { get; }
    public int Count => _x.Length;
    public IReadOnlyList<(float X, float Z, float Heading)> Grid { get; }
    /// <summary>Arc lengths of the checkpoints, in order; the first is the start line (0).</summary>
    public IReadOnlyList<float> Checkpoints { get; }
    public IReadOnlyList<(float X, float Z, byte Kind)> Bonuses { get; }

    public RaceTrack(float halfWidth, IReadOnlyList<(float X, float Z)> centre,
        IReadOnlyList<(float X, float Z, float Heading)> grid, IReadOnlyList<float> checkpoints,
        IReadOnlyList<(float X, float Z, byte Kind)> bonuses)
    {
        HalfWidth = halfWidth;
        _x = centre.Select(p => p.X).ToArray();
        _z = centre.Select(p => p.Z).ToArray();
        _s = new float[_x.Length];
        var length = 0f;
        for (var i = 0; i < _x.Length; i++)
        {
            _s[i] = length;
            var j = (i + 1) % _x.Length;
            length += MathF.Sqrt((_x[j] - _x[i]) * (_x[j] - _x[i]) + (_z[j] - _z[i]) * (_z[j] - _z[i]));
        }
        Length = length;
        Grid = grid;
        Checkpoints = checkpoints;
        Bonuses = bonuses;
    }

    /// <summary>Where a point is along the track.</summary>
    /// <param name="Index">The sample starting the nearest stretch.</param>
    /// <param name="S">Arc length of the nearest point on the centre line, 0 ≤ S &lt; Length.</param>
    /// <param name="Distance">How far the point is from the centre line.</param>
    public readonly record struct Place(int Index, float S, float Distance);

    /// <summary>
    /// The nearest point of the centre line. With a <paramref name="hint"/> (the sample a racer
    /// was at) only the stretches round it are looked at — the track's other parts are far.
    /// </summary>
    public Place Locate(float x, float z, int hint = -1)
    {
        var n = _x.Length;
        var from = hint < 0 ? 0 : hint - Window;
        var to = hint < 0 ? n - 1 : hint + Window;
        var best = new Place(0, 0, float.MaxValue);
        var bestSquared = float.MaxValue;
        for (var k = from; k <= to; k++)
        {
            var i = ((k % n) + n) % n;
            var j = i + 1 == n ? 0 : i + 1;
            var ax = _x[i];
            var az = _z[i];
            var dx = _x[j] - ax;
            var dz = _z[j] - az;
            var lengthSquared = dx * dx + dz * dz;
            var t = lengthSquared > 0 ? Math.Clamp(((x - ax) * dx + (z - az) * dz) / lengthSquared, 0, 1) : 0;
            var px = ax + dx * t - x;
            var pz = az + dz * t - z;
            var squared = px * px + pz * pz;
            if (squared >= bestSquared)
                continue;
            bestSquared = squared;
            var s = _s[i] + t * MathF.Sqrt(lengthSquared);
            best = new Place(i, s >= Length ? s - Length : s, 0);
        }
        return best with { Distance = MathF.Sqrt(bestSquared) };
    }

    /// <summary>How deep a round car of <see cref="CityMap.CarRadius"/> at (x, z) would be in a wall; ≤ 0 = free.</summary>
    public float Depth(float x, float z, int hint = -1) =>
        Locate(x, z, hint).Distance + CityMap.CarRadius - HalfWidth;

    /// <summary>The centre line's point at arc length <paramref name="s"/> (any, wrapped) and the way along it there.</summary>
    public (float X, float Z, float Heading, int Index) At(float s)
    {
        s %= Length;
        if (s < 0)
            s += Length;
        var lo = 0;
        var hi = _s.Length;
        while (hi - lo > 1)
        {
            var mid = (lo + hi) >> 1;
            if (_s[mid] <= s)
                lo = mid;
            else
                hi = mid;
        }
        var j = lo + 1 == _x.Length ? 0 : lo + 1;
        var segment = (j == 0 ? Length : _s[j]) - _s[lo];
        var t = segment > 0 ? (s - _s[lo]) / segment : 0;
        var dx = _x[j] - _x[lo];
        var dz = _z[j] - _z[lo];
        return (_x[lo] + dx * t, _z[lo] + dz * t, MathF.Atan2(dx, -dz), lo);
    }

    /// <summary>How far ahead <paramref name="to"/> is of <paramref name="from"/> along the lap, in (−Length/2, Length/2].</summary>
    public float Ahead(float from, float to)
    {
        var d = to - from;
        if (d > Length / 2)
            d -= Length;
        else if (d <= -Length / 2)
            d += Length;
        return d;
    }

    private static RaceTrack Load()
    {
        using var stream = typeof(RaceTrack).Assembly.GetManifestResourceStream("city-stadium.json")!;
        var file = JsonSerializer.Deserialize<File>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        return new RaceTrack(file.HalfWidth,
            file.Centre.Select(p => (p[0], p[1])).ToArray(),
            file.Grid.Select(g => (g.X, g.Z, g.Heading)).ToArray(),
            file.Checkpoints,
            file.Bonuses.Select(b => (b.X, b.Z, b.Kind)).ToArray());
    }

    private sealed record File(float HalfWidth, float[][] Centre, Slot[] Grid, float[] Checkpoints, Spot[] Bonuses);
    private sealed record Slot(float X, float Z, float Heading);
    private sealed record Spot(float X, float Z, byte Kind);
}

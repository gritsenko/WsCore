namespace WsServer.Games.Mechs;

public sealed record MechObstacle(string Kind, float X, float Z, float Width, float Depth, float Height)
{
    public float MinX => X - Width / 2;
    public float MaxX => X + Width / 2;
    public float MinZ => Z - Depth / 2;
    public float MaxZ => Z + Depth / 2;
}

public sealed record MechPoint(float X, float Z);
public sealed record MechDecor(string Kind, float X, float Z);

/// <summary>
/// The arena (Arena.json, shared with the page): axis-aligned obstacles that stop both mechs
/// and shots, the square a mech stays in, spawn points and repair kits. The collision code here
/// is mirrored by the page's prediction (mechs/Motion.ts) — keep the two the same arithmetic.
/// </summary>
public sealed record MechMap(float Half, float Limit, MechObstacle[] Obstacles, MechPoint[] Spawns, MechPoint[] Kits,
    MechDecor[] Decor)
{
    public static readonly MechMap Default = MechRules.Load<MechMap>("mechs-arena.json");

    /// <summary>Pushes a circle out of every obstacle it overlaps and back inside the arena.</summary>
    public void Resolve(ref float x, ref float z, float radius)
    {
        for (var pass = 0; pass < 2; pass++)
        {
            foreach (var o in Obstacles)
            {
                var cx = Math.Clamp(x, o.MinX, o.MaxX);
                var cz = Math.Clamp(z, o.MinZ, o.MaxZ);
                var dx = x - cx;
                var dz = z - cz;
                var d2 = dx * dx + dz * dz;
                if (d2 >= radius * radius)
                    continue;
                if (d2 > 1e-8f)
                {
                    var d = MathF.Sqrt(d2);
                    x += dx / d * (radius - d);
                    z += dz / d * (radius - d);
                    continue;
                }
                // The centre is inside: out by the shortest way.
                var left = x - o.MinX + radius;
                var right = o.MaxX - x + radius;
                var top = z - o.MinZ + radius;
                var bottom = o.MaxZ - z + radius;
                var least = MathF.Min(MathF.Min(left, right), MathF.Min(top, bottom));
                if (least == left) x -= left;
                else if (least == right) x += right;
                else if (least == top) z -= top;
                else z += bottom;
            }
        }
        var edge = Limit - radius;
        x = Math.Clamp(x, -edge, edge);
        z = Math.Clamp(z, -edge, edge);
    }

    /// <summary>True if a circle here overlaps nothing.</summary>
    public bool IsFree(float x, float z, float radius)
    {
        if (MathF.Abs(x) > Limit - radius || MathF.Abs(z) > Limit - radius)
            return false;
        foreach (var o in Obstacles)
        {
            var dx = x - Math.Clamp(x, o.MinX, o.MaxX);
            var dz = z - Math.Clamp(z, o.MinZ, o.MaxZ);
            if (dx * dx + dz * dz < radius * radius)
                return false;
        }
        return true;
    }

    /// <summary>
    /// Where along the segment (0..1) it first enters an obstacle or leaves the arena; 1 = never
    /// (the slab test, obstacles grown by <paramref name="grow"/>).
    /// </summary>
    public float Cast(float x0, float z0, float x1, float z1, float grow = 0)
    {
        var dx = x1 - x0;
        var dz = z1 - z0;
        var best = 1f;
        foreach (var o in Obstacles)
        {
            var t = SegmentBox(x0, z0, dx, dz, o.MinX - grow, o.MaxX + grow, o.MinZ - grow, o.MaxZ + grow);
            if (t < best)
                best = t;
        }
        var limit = Half;
        if (MathF.Abs(x1) > limit || MathF.Abs(z1) > limit)
        {
            var t = SegmentLeaves(x0, dx, limit);
            t = MathF.Min(t, SegmentLeaves(z0, dz, limit));
            best = MathF.Min(best, t);
        }
        return best;
    }

    public bool LineOfSight(float x0, float z0, float x1, float z1) => Cast(x0, z0, x1, z1) >= 1;

    private static float SegmentBox(float x0, float z0, float dx, float dz, float minX, float maxX, float minZ, float maxZ)
    {
        float enter = 0, exit = 1;
        if (!Slab(x0, dx, minX, maxX, ref enter, ref exit) || !Slab(z0, dz, minZ, maxZ, ref enter, ref exit))
            return 1;
        // Starting inside counts as hitting at once.
        return enter;
    }

    private static bool Slab(float start, float delta, float min, float max, ref float enter, ref float exit)
    {
        if (MathF.Abs(delta) < 1e-9f)
            return start >= min && start <= max;
        var t0 = (min - start) / delta;
        var t1 = (max - start) / delta;
        if (t0 > t1)
            (t0, t1) = (t1, t0);
        enter = MathF.Max(enter, t0);
        exit = MathF.Min(exit, t1);
        return enter <= exit;
    }

    private static float SegmentLeaves(float start, float delta, float limit)
    {
        if (MathF.Abs(delta) < 1e-9f)
            return 1;
        var end = start + delta;
        if (MathF.Abs(end) <= limit)
            return 1;
        var boundary = end > 0 ? limit : -limit;
        return Math.Clamp((boundary - start) / delta, 0, 1);
    }
}

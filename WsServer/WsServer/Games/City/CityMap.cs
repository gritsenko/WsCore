using System.Text.Json;

namespace WsServer.Games;

/// <summary>
/// The district (District.json, made by tools/city/district.mjs and shared with the page):
/// the limit, the road grid, the garage, the spawn bays and every box a car stops at.
/// </summary>
public static class CityMap
{
    public const float CarRadius = 1.65f;

    private static readonly District Map = LoadDistrict();

    public static float Limit => Map.Limit;
    /// <summary>The road axes, the same on x and z: the grid's nodes are every pair of them.</summary>
    public static IReadOnlyList<float> RoadCenters => Map.RoadCenters;
    /// <summary>Half the road's width: an intersection is the square of this half-size around its node.</summary>
    public static float RoadHalf => Map.RoadWidth / 2;
    /// <summary>The sidewalk's width beyond the road's edge.</summary>
    public static float Sidewalk => Map.Sidewalk;
    /// <summary>Where a car stops to use the garage.</summary>
    public static (float MinX, float MaxX, float MinZ, float MaxZ) Garage =>
        (Map.Garage.MinX, Map.Garage.MaxX, Map.Garage.MinZ, Map.Garage.MaxZ);

    /// <summary>The nearest road axis to a coordinate.</summary>
    public static float NearestRoad(float at)
    {
        var best = Map.RoadCenters[0];
        foreach (var road in Map.RoadCenters)
            if (MathF.Abs(road - at) < MathF.Abs(best - at))
                best = road;
        return best;
    }

    /// <summary>Where a car stops to enter the stadium (in front of its gate).</summary>
    public static (float MinX, float MaxX, float MinZ, float MaxZ) Stadium =>
        (Map.Stadium.MinX, Map.Stadium.MaxX, Map.Stadium.MinZ, Map.Stadium.MaxZ);

    /// <summary>Where a car back from a race comes out, and which way it faces.</summary>
    public static (float X, float Z, float Heading) StadiumExit =>
        (Map.StadiumExit.X, Map.StadiumExit.Z, Map.StadiumExit.Heading);

    public static bool InStadiumZone(float x, float z) =>
        x >= Map.Stadium.MinX && x <= Map.Stadium.MaxX && z >= Map.Stadium.MinZ && z <= Map.Stadium.MaxZ;

    public static bool InGarageZone(float x, float z) =>
        x >= Map.Garage.MinX && x <= Map.Garage.MaxX && z >= Map.Garage.MinZ && z <= Map.Garage.MaxZ;

    /// <summary>The spawn bay of this number: rows of bays on the garage street, nose to +x.</summary>
    public static (float X, float Z) Bay(int bay) =>
        (Map.Bays.X + bay % Map.Bays.PerRow * Map.Bays.Step, Map.Bays.Z + bay / Map.Bays.PerRow * Map.Bays.Step);

    /// <summary>How deep a car at (x, z) would be in the limit or an obstacle; ≤ 0 = free.</summary>
    public static float Penetration(float x, float z)
    {
        var depth = MathF.Max(MathF.Abs(x), MathF.Abs(z)) + CarRadius - Map.Limit;
        foreach (var box in Map.Obstacles)
            depth = MathF.Max(depth, CarRadius - Distance(box, x, z));
        return depth;
    }

    /// <summary>Distance from the point to the nearest building or prop (0 = inside one).</summary>
    public static float Clearance(float x, float z)
    {
        var nearest = float.MaxValue;
        foreach (var box in Map.Obstacles)
            nearest = MathF.Min(nearest, Distance(box, x, z));
        return nearest;
    }

    private static float Distance(Box box, float x, float z)
    {
        var dx = MathF.Max(0, MathF.Abs(x - box.X) - box.Width / 2);
        var dz = MathF.Max(0, MathF.Abs(z - box.Z) - box.Depth / 2);
        return MathF.Sqrt(dx * dx + dz * dz);
    }

    private static District LoadDistrict()
    {
        using var stream = typeof(CityMap).Assembly.GetManifestResourceStream("city-district.json")!;
        return JsonSerializer.Deserialize<District>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }

    private sealed record District(
        float Limit,
        float[] RoadCenters,
        float RoadWidth,
        float Sidewalk,
        Zone Garage,
        Bays Bays,
        Zone Stadium,
        Exit StadiumExit,
        Box[] Buildings,
        Box[]? Props)
    {
        /// <summary>Buildings, then trees, lamps and containers: every box a car stops at.</summary>
        public Box[] Obstacles { get; } = [.. Buildings, .. Props ?? []];
    }

    private sealed record Box(float X, float Z, float Width, float Depth);
    private sealed record Zone(float MinX, float MaxX, float MinZ, float MaxZ);
    private sealed record Bays(float X, float Z, float Step, int PerRow);
    private sealed record Exit(float X, float Z, float Heading);
}

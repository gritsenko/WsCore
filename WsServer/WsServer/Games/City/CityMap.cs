using System.Text.Json;

namespace WsServer.Games;

/// <summary>The district (District.json, shared with the page): the limit, the roads and every box a car stops at.</summary>
public static class CityMap
{
    public const float CarRadius = 1.65f;
    /// <summary>Distance between neighbouring road axes (they are at -48, 0, 48 on both axes).</summary>
    public const float Block = 48;
    /// <summary>Half the road's width: an intersection is the square of this half-size around its node.</summary>
    public const float RoadHalf = 6;

    private static readonly District Map = LoadDistrict();

    public static float Limit => Map.Limit;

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

    private sealed record District(float Limit, Box[] Buildings, Box[]? Props)
    {
        /// <summary>Buildings, then trees, lamps and containers: every box a car stops at.</summary>
        public Box[] Obstacles { get; } = [.. Buildings, .. Props ?? []];
    }

    private sealed record Box(float X, float Z, float Width, float Depth);
}

using System.Text.Json;

namespace WsServer.Games;

/// <summary>One car of Voxel City (a row of Cars.json — the page imports the same file).</summary>
public sealed record CityCar(
    byte Id, string Name, int Price, float MaxSpeed, float ReverseSpeed, float Acceleration, float Turn,
    float Durability, int RepairPerPercent, float PassengerRate, float ParcelRate);

public sealed record CityHandbrake(float Deceleration, float Turn);

/// <summary>
/// How the tyres hold sideways, in units per second² taken off the sideways speed: <c>Hold</c>
/// while gripping, <c>Slide</c> once the car slides faster than <c>Breakaway</c> sideways (a
/// drift keeps going), <c>Handbrake</c> with the rear wheels locked.
/// </summary>
public sealed record CityGrip(float Hold, float Slide, float Breakaway, float Handbrake);

/// <summary>The cars and the numbers every car shares, read once from the embedded Cars.json.</summary>
public sealed record CityCars(CityHandbrake Handbrake, CityGrip Grip, float Coast, float WreckedSpeed, float DamageSpeedLoss, CityCar[] Cars)
{
    public static readonly CityCars Default = Load();

    public int Count => Cars.Length;
    public CityCar this[int id] => Cars[id];

    private static CityCars Load()
    {
        using var stream = typeof(CityCars).Assembly.GetManifestResourceStream("city-cars.json")!;
        var cars = JsonSerializer.Deserialize<CityCars>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        // The id is the index everywhere (the owned mask, the damage array, the wire).
        for (var i = 0; i < cars.Cars.Length; i++)
            if (cars.Cars[i].Id != i)
                throw new InvalidDataException($"Cars.json: car #{i} has id {cars.Cars[i].Id}");
        return cars;
    }
}

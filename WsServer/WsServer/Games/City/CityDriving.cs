using System.Diagnostics;
using System.Text.Json;
using Game.ServerLogic.Games.Events;
using WsServer.Abstract;
using WsServer.Rooms;

namespace WsServer.Games;

/// <summary>Authoritative driving simulation for the portal's Voxel City room. Tick thread only.</summary>
public sealed class CityDriving(GameCatalog catalog, RoomManager rooms, IGameMessenger messenger, GameServerOptions options)
{
    public const string Slug = "voxel-city";
    private const float CarRadius = 1.65f;
    /// <summary>Speed kept per step while sliding along an obstacle.</summary>
    private const float SlideKeep = 0.85f;
    /// <summary>A slide needs at least this share of the move along its axis; a head-on hit stops.</summary>
    private const float SlideShare = 0.2f;
    private const int Capacity = 16;
    private const int InputMask = 31;
    private const byte TimedSnapshotsFlag = 32;
    private static readonly District Map = LoadDistrict();
    private readonly Dictionary<uint, Driver> _drivers = new();
    private readonly float _step = Math.Clamp(options.TickIntervalMs / 1000f, 0.001f, 0.05f);
    private readonly int _snapshotEveryTicks = Math.Max(1, options.SnapshotSendEveryTicks);
    private string? _gameId;
    private double _simulationTimeMs;
    private int _ticksSinceSnapshot;

    public void Drive(uint clientId, string? gameId, byte keys)
    {
        if (gameId is null || (keys & ~(InputMask | TimedSnapshotsFlag)) != 0 ||
            catalog.Find(gameId) is not { Current: not null } game || game.Id != gameId || game.Game.Slug != Slug ||
            rooms.GetClientRoom(clientId)?.Id != game.RoomId)
            return;

        if (_gameId != gameId)
        {
            _drivers.Clear();
            _gameId = gameId;
            _ticksSinceSnapshot = 0;
        }

        if (!_drivers.TryGetValue(clientId, out var driver))
        {
            if (_drivers.Count >= Capacity || Spawn() is not { } spawned)
                return;
            driver = spawned;
            _drivers.Add(clientId, driver);
        }

        driver.Keys = (byte)(keys & InputMask);
        // Keep the original payload for pages opened before this server release.
        driver.TimedSnapshots |= (keys & TimedSnapshotsFlag) != 0;
        driver.LastInput = Stopwatch.GetTimestamp();
    }

    public void Tick()
    {
        if (_drivers.Count == 0 || _gameId is null)
            return;
        var game = catalog.Find(_gameId);
        if (game is null || game.Game.Slug != Slug || rooms.GetRoom(game.RoomId) is not { } room)
        {
            _drivers.Clear();
            _gameId = null;
            return;
        }

        foreach (var (id, driver) in _drivers)
        {
            if (!room.Clients.ContainsKey(id))
                _drivers.Remove(id);
            else
                Step(driver);
        }

        _simulationTimeMs += _step * 1000d;
        if (++_ticksSinceSnapshot < _snapshotEveryTicks)
            return;
        _ticksSinceSnapshot = 0;
        if (_drivers.Count == 0)
            return;

        var cars = new List<CityCarState>(_drivers.Count);
        foreach (var (id, driver) in _drivers)
        {
            cars.Add(new CityCarState
            {
                ClientId = id,
                Name = room.GetClient(id)?.Name ?? string.Empty,
                X = driver.X,
                Z = driver.Z,
                Heading = driver.Heading,
                Speed = driver.Speed,
                Color = driver.Color
            });
        }
        messenger.BroadcastRoomSnapshot(room.Id, new CityTimedSnapshotEvent
        {
            GameId = game.Id,
            ServerTimeMs = _simulationTimeMs,
            Cars = cars
        }, PrefersTimedSnapshots);
        messenger.BroadcastRoomSnapshot(room.Id, new CitySnapshotEvent { GameId = game.Id, Cars = cars },
            id => !PrefersTimedSnapshots(id));
    }

    private bool PrefersTimedSnapshots(uint clientId) =>
        _drivers.TryGetValue(clientId, out var driver) && driver.TimedSnapshots;

    private Driver? Spawn()
    {
        for (var bay = 0; bay < Capacity; bay++)
        {
            var x = -39 + bay % 8 * 5;
            var z = 45 + bay / 8 * 5;
            if (Penetration(x, z, null) <= 0)
                return new Driver { X = x, Z = z, Heading = MathF.PI / 2, Color = FreeColor() };
        }
        return null;
    }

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

    private void Step(Driver car)
    {
        var keys = Stopwatch.GetElapsedTime(car.LastInput).TotalSeconds <= 0.4 ? car.Keys : 0;
        var throttle = (keys & 1) - ((keys >> 1) & 1);
        var steer = ((keys >> 2) & 1) - ((keys >> 3) & 1);
        var handbrake = (keys & 16) != 0;
        var target = throttle > 0 ? 31f : throttle < 0 ? -12f : 0f;
        var acceleration = throttle == 0 ? 8f : 23f;
        if (handbrake)
        {
            target = 0;
            acceleration = 31;
        }
        car.Speed += Math.Clamp(target - car.Speed, -acceleration * _step, acceleration * _step);
        var grip = Math.Clamp(MathF.Abs(car.Speed) / 5, throttle == 0 ? 0 : 0.3f, 1);
        var turn = handbrake ? 3.2f : 2.15f;
        car.Heading = MathF.IEEERemainder(
            car.Heading + steer * turn * grip * MathF.Sign(car.Speed) * _step, MathF.Tau);
        var travel = car.Speed * _step;
        var x = car.X + MathF.Sin(car.Heading) * travel;
        var z = car.Z - MathF.Cos(car.Heading) * travel;
        // A move is refused only if it pushes further into something, so a car left touching
        // an obstacle can always back out. A refused move slides along the obstacle on one axis
        // (the boxes are axis-aligned) and loses speed; only a move refused on both axes stops
        // the car. The page's prediction (Driving.ts stepCar) does exactly the same.
        var here = Penetration(car.X, car.Z, car);
        bool Allowed(float nx, float nz)
        {
            var depth = Penetration(nx, nz, car);
            return depth <= 0 || depth < here - 0.0001f;
        }

        if (Allowed(x, z))
        {
            car.X = x;
            car.Z = z;
        }
        else if (MathF.Abs(x - car.X) > SlideShare * MathF.Abs(travel) && Allowed(x, car.Z))
        {
            car.X = x;
            car.Speed *= SlideKeep;
        }
        else if (MathF.Abs(z - car.Z) > SlideShare * MathF.Abs(travel) && Allowed(car.X, z))
        {
            car.Z = z;
            car.Speed *= SlideKeep;
        }
        else
        {
            car.Speed = 0;
        }
    }

    /// <summary>How deep a car at (x, z) would be in the limit, an obstacle or another car; ≤ 0 = free.</summary>
    private float Penetration(float x, float z, Driver? self)
    {
        var depth = MathF.Max(MathF.Abs(x), MathF.Abs(z)) + CarRadius - Map.Limit;
        foreach (var building in Map.Obstacles)
        {
            var dx = MathF.Max(0, MathF.Abs(x - building.X) - building.Width / 2);
            var dz = MathF.Max(0, MathF.Abs(z - building.Z) - building.Depth / 2);
            depth = MathF.Max(depth, CarRadius - MathF.Sqrt(dx * dx + dz * dz));
        }
        foreach (var other in _drivers.Values)
        {
            if (other == self)
                continue;
            var dx = x - other.X;
            var dz = z - other.Z;
            depth = MathF.Max(depth, 2 * CarRadius - MathF.Sqrt(dx * dx + dz * dz));
        }
        return depth;
    }

    private static District LoadDistrict()
    {
        using var stream = typeof(CityDriving).Assembly.GetManifestResourceStream("city-district.json")!;
        return JsonSerializer.Deserialize<District>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }

    private sealed record District(float Limit, Building[] Buildings, Building[]? Props)
    {
        /// <summary>Buildings, then trees, lamps and containers: every box a car stops at.</summary>
        public Building[] Obstacles { get; } = [.. Buildings, .. Props ?? []];
    }

    private sealed record Building(float X, float Z, float Width, float Depth);
    private sealed class Driver
    {
        public float X, Z, Heading, Speed;
        public byte Keys;
        public byte Color;
        public bool TimedSnapshots;
        public long LastInput;
    }
}

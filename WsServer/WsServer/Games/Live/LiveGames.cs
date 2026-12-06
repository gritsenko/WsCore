using System.Diagnostics;
using WsServer.Abstract;
using WsServer.Rooms;
using WsServer.Sessions;

namespace WsServer.Games.Live;

/// <summary>
/// The generic channel between portal games and their server modules: routes
/// <see cref="Game.ServerLogic.Games.Requests.GameInputRequest"/> to the session of the
/// game's <see cref="ILiveGame"/> (by slug), tells sessions who left, ticks them and closes
/// them. Games without a module ignore input. Tick thread only.
/// </summary>
public sealed class LiveGames(IEnumerable<ILiveGame> modules, GameCatalog catalog, RoomManager rooms,
    SessionManager sessions, IGameMessenger messenger, GameServerOptions options)
{
    public const int MaxInputBytes = 512;
    /// <summary>Token bucket per connection: this many messages a second, up to this burst.</summary>
    public const double InputsPerSecond = 60, InputBurst = 60;
    /// <summary>A session whose room has been empty this long is closed (its bots go too).</summary>
    public static readonly TimeSpan EmptyRoomTimeout = TimeSpan.FromSeconds(30);

    private readonly Dictionary<string, ILiveGame> _modules =
        modules.ToDictionary(m => m.Slug, StringComparer.Ordinal);

    private sealed class Open(ILiveGame module, ILiveSession session)
    {
        public readonly ILiveGame Module = module;
        public readonly ILiveSession Session = session;
        /// <summary>Clients that sent input and are still told about (Left goes once).</summary>
        public readonly HashSet<uint> Players = new();
        public long EmptySince;
    }

    private sealed class Bucket
    {
        public double Tokens = InputBurst;
        public long At = Stopwatch.GetTimestamp();
    }

    private readonly Dictionary<string, Open> _open = new();
    private readonly Dictionary<uint, Bucket> _buckets = new();
    private readonly List<uint> _gone = new();
    private readonly List<string> _closing = new();
    private readonly float _tickSeconds = Math.Clamp(options.TickIntervalMs / 1000f, 0.001f, 0.05f);

    /// <summary>The open session of a game (tests).</summary>
    public ILiveSession? SessionOf(string gameId) => _open.GetValueOrDefault(gameId)?.Session;

    public void Input(uint clientId, string? gameId, byte[]? data)
    {
        if (gameId is null || data is null || data.Length == 0 || data.Length > MaxInputBytes)
            return;
        if (catalog.Find(gameId) is not { Current: not null } game || game.Id != gameId ||
            !_modules.TryGetValue(game.Game.Slug, out var module) ||
            rooms.GetClientRoom(clientId)?.Id != game.RoomId || !Allow(clientId))
            return;

        if (!_open.TryGetValue(gameId, out var open) || open.Module != module)
        {
            Close(gameId);
            var context = new LiveContext(gameId, messenger, catalog, rooms, sessions, _tickSeconds);
            open = new Open(module, module.Open(context));
            _open[gameId] = open;
        }
        open.Players.Add(clientId);
        open.Session.Input(clientId, data);
    }

    public void Tick()
    {
        if (_open.Count == 0)
            return;
        foreach (var (gameId, open) in _open)
        {
            var game = catalog.Find(gameId);
            var room = game is { Current: not null } ? rooms.GetRoom(game.RoomId) : null;
            if (room is null || !_modules.TryGetValue(game!.Game.Slug, out var module) || module != open.Module)
            {
                _closing.Add(gameId);
                continue;
            }
            foreach (var id in open.Players)
                if (!room.Clients.ContainsKey(id))
                    _gone.Add(id);
            foreach (var id in _gone)
            {
                open.Players.Remove(id);
                open.Session.Left(id);
            }
            _gone.Clear();

            if (room.IsEmpty)
            {
                if (open.EmptySince == 0)
                    open.EmptySince = Stopwatch.GetTimestamp();
                else if (Stopwatch.GetElapsedTime(open.EmptySince) >= EmptyRoomTimeout)
                {
                    _closing.Add(gameId);
                    continue;
                }
            }
            else
                open.EmptySince = 0;
            open.Session.Tick(_tickSeconds);
        }
        foreach (var gameId in _closing)
            Close(gameId);
        _closing.Clear();

        // Buckets of connections that are gone (a full bucket is the same as none).
        if (_buckets.Count > 256)
            foreach (var id in _buckets.Keys.ToList())
                if (sessions.Get(id) is null)
                    _buckets.Remove(id);
    }

    private void Close(string gameId)
    {
        if (_open.Remove(gameId, out var open))
            open.Session.Dispose();
    }

    private bool Allow(uint clientId)
    {
        if (!_buckets.TryGetValue(clientId, out var bucket))
            _buckets[clientId] = bucket = new Bucket();
        var now = Stopwatch.GetTimestamp();
        bucket.Tokens = Math.Min(InputBurst,
            bucket.Tokens + Stopwatch.GetElapsedTime(bucket.At, now).TotalSeconds * InputsPerSecond);
        bucket.At = now;
        if (bucket.Tokens < 1)
            return false;
        bucket.Tokens -= 1;
        return true;
    }
}

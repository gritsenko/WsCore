using System.Diagnostics;

namespace WsServer.Games.Live;

/// <summary>
/// The live channel: games connect straight to their server module over <c>/live/{slug}</c>
/// (<see cref="LiveSocket"/>), wherever the game is hosted — this portal, the jam, anywhere.
/// Routes a connection's bytes to the session of the slug's <see cref="ILiveGame"/>, tells the
/// session who left, ticks it and closes it once nobody has been connected for
/// <see cref="EmptyTimeout"/>.
/// <para>Admission (<see cref="TryAdmit"/> / <see cref="Release"/> — connection limits, the
/// slug check) is thread-safe and runs on socket threads; everything else is tick thread only.</para>
/// </summary>
public sealed class LiveGames(IEnumerable<ILiveGame> modules, GameServerOptions options)
{
    public const int MaxInputBytes = 512;
    /// <summary>Token bucket per connection: this many messages a second, up to this burst.</summary>
    public const double InputsPerSecond = 60, InputBurst = 60;
    /// <summary>A session nobody has been connected to this long is closed (its bots go too).</summary>
    public static readonly TimeSpan EmptyTimeout = TimeSpan.FromSeconds(30);

    private readonly Dictionary<string, ILiveGame> _modules =
        modules.ToDictionary(m => m.Slug, StringComparer.Ordinal);

    // ---- admission (any thread) -----------------------------------------------------------

    private readonly Lock _admitLock = new();
    private readonly Dictionary<uint, ILiveConnection?> _admitted = new(); // guarded by _admitLock (null until upgraded)
    private readonly Dictionary<string, int> _perIp = new();                // guarded by _admitLock
    private bool _stopping;                                                 // guarded by _admitLock
    private int _nextId;

    public bool Knows(string slug) => _modules.ContainsKey(slug);

    /// <summary>Live sockets open now (all games).</summary>
    public int Connections
    {
        get { lock (_admitLock) return _admitted.Count; }
    }

    public enum Admission { Ok, Full, TooManyFromIp, Stopping }

    /// <summary>
    /// Counts a socket in before its upgrade and gives it an id (its own number space, apart
    /// from the main socket's client ids). Every <see cref="Admission.Ok"/> is paired with a
    /// <see cref="Release"/>.
    /// </summary>
    public Admission TryAdmit(string ip, out uint id)
    {
        id = 0;
        lock (_admitLock)
        {
            if (_stopping)
                return Admission.Stopping;
            if (_admitted.Count >= options.LiveMaxConnections)
                return Admission.Full;
            var fromIp = _perIp.GetValueOrDefault(ip);
            if (fromIp >= options.LiveMaxConnectionsPerIp)
                return Admission.TooManyFromIp;
            _perIp[ip] = fromIp + 1;
            id = (uint)Interlocked.Increment(ref _nextId);
            _admitted[id] = null;
            return Admission.Ok;
        }
    }

    /// <summary>The upgraded socket of an admitted id, so a shutdown can close it. False = shutting down.</summary>
    public bool Attach(ILiveConnection connection)
    {
        lock (_admitLock)
        {
            if (_stopping || !_admitted.ContainsKey(connection.Id))
                return false;
            _admitted[connection.Id] = connection;
            return true;
        }
    }

    public void Release(uint id, string ip)
    {
        lock (_admitLock)
        {
            if (!_admitted.Remove(id))
                return;
            if (_perIp.GetValueOrDefault(ip) <= 1)
                _perIp.Remove(ip);
            else
                _perIp[ip]--;
        }
    }

    /// <summary>Graceful shutdown: refuses new sockets and closes the open ones.</summary>
    public void TerminateAll()
    {
        List<ILiveConnection> open;
        lock (_admitLock)
        {
            _stopping = true;
            open = _admitted.Values.OfType<ILiveConnection>().ToList();
        }
        foreach (var connection in open)
            connection.Terminate();
    }

    // ---- the games (tick thread) ----------------------------------------------------------

    /// <summary>One slug: who is connected, and its session once somebody sent input.</summary>
    private sealed class Game(ILiveGame module)
    {
        public readonly ILiveGame Module = module;
        public readonly Dictionary<uint, ILiveConnection> Connected = new();
        public ILiveSession? Session;
        /// <summary>Connections that sent input and are still to be told about (Left goes once).</summary>
        public readonly HashSet<uint> Players = new();
        public long EmptySince;
    }

    private sealed class Bucket
    {
        public double Tokens = InputBurst;
        public long At = Stopwatch.GetTimestamp();
    }

    private readonly Dictionary<string, Game> _games = new();
    private readonly Dictionary<uint, (Game Game, Bucket Bucket)> _connections = new();
    private readonly List<string> _closing = new();
    private readonly float _tickSeconds = Math.Clamp(options.TickIntervalMs / 1000f, 0.001f, 0.05f);

    /// <summary>The open session of a slug (tests).</summary>
    public ILiveSession? SessionOf(string slug) => _games.GetValueOrDefault(slug)?.Session;

    /// <summary>A socket finished its handshake.</summary>
    public void Connect(ILiveConnection connection)
    {
        if (!_modules.TryGetValue(connection.Slug, out var module) || _connections.ContainsKey(connection.Id))
            return;
        if (!_games.TryGetValue(connection.Slug, out var game))
            _games[connection.Slug] = game = new Game(module);
        game.Connected[connection.Id] = connection;
        game.EmptySince = 0;
        _connections[connection.Id] = (game, new Bucket());
    }

    public void Input(uint connectionId, byte[] data)
    {
        if (data.Length == 0 || data.Length > MaxInputBytes ||
            !_connections.TryGetValue(connectionId, out var entry) || !Allow(entry.Bucket))
            return;
        var game = entry.Game;
        game.Session ??= game.Module.Open(new LiveContext(game.Module.Slug, game.Connected, _tickSeconds));
        game.Players.Add(connectionId);
        game.Session.Input(connectionId, data);
    }

    public void Disconnect(uint connectionId)
    {
        if (!_connections.Remove(connectionId, out var entry))
            return;
        var game = entry.Game;
        game.Connected.Remove(connectionId);
        if (game.Players.Remove(connectionId))
            game.Session?.Left(connectionId);
    }

    public void Tick()
    {
        if (_games.Count == 0)
            return;
        foreach (var (slug, game) in _games)
        {
            if (game.Connected.Count == 0)
            {
                if (game.EmptySince == 0)
                    game.EmptySince = Stopwatch.GetTimestamp();
                else if (Stopwatch.GetElapsedTime(game.EmptySince) >= EmptyTimeout)
                {
                    _closing.Add(slug);
                    continue;
                }
            }
            game.Session?.Tick(_tickSeconds);
        }
        foreach (var slug in _closing)
            if (_games.Remove(slug, out var game))
                game.Session?.Dispose();
        _closing.Clear();
    }

    private static bool Allow(Bucket bucket)
    {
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

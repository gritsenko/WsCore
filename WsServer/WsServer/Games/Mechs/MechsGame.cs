using WsServer.Games.Live;

namespace WsServer.Games.Mechs;

/// <summary>Voxel Mechs' server module on the live channel (<c>/live/voxel-mechs</c>).</summary>
public sealed class MechsGame(GameServerOptions options) : ILiveGame
{
    public const string Slug = "voxel-mechs";
    string ILiveGame.Slug => Slug;

    public ILiveSession Open(LiveContext context) => new MechsSession(context, options);
}

/// <summary>
/// The arena: connections that said hello watch it, and get a mech when there is room (one
/// per player — another tab of the same player watches, and takes the mech over when the
/// first one goes). A player whose connection drops keeps the mech for
/// <see cref="GameServerOptions.MechsHoldSeconds"/> and gets it back on reconnecting. Bots
/// fill the arena to <see cref="MechArena.MaxMechs"/> while anybody plays, and make room for
/// people. The arena sleeps while nobody plays and starts a fresh match when somebody comes.
/// Scores go to the platform's boards from the game itself (Jam SDK). Tick thread only.
/// </summary>
public sealed class MechsSession : ILiveSession
{
    private static readonly string[] BotNames =
        ["Ржавчина", "Болт", "Шестерня", "Гайка", "Поршень", "Клапан", "Домкрат", "Заклёпка", "Шуруп", "Тиски"];

    private sealed class Viewer
    {
        public byte MechId;
        public string Player = string.Empty;
        public byte Watching;
    }

    /// <summary>A mech whose player's connection dropped, waiting for them.</summary>
    private sealed class Hold
    {
        public byte MechId;
        public float Left;
    }

    private readonly LiveContext _context;
    private readonly Dictionary<uint, Viewer> _viewers = new();
    private readonly Dictionary<string, Hold> _holds = new();
    private readonly List<string> _expired = new();
    private readonly float _holdSeconds;
    private readonly int _sendEvery;
    private readonly Random _random;
    private int _ticks;

    public MechArena Arena { get; }

    public MechsSession(LiveContext context, GameServerOptions options)
    {
        _context = context;
        _holdSeconds = (float)Math.Max(0, options.MechsHoldSeconds);
        _sendEvery = Math.Max(1, options.SnapshotSendEveryTicks);
        var seed = options.MechsSeed != 0 ? options.MechsSeed : System.Random.Shared.Next();
        _random = new Random(seed);
        Arena = new MechArena(seed);
    }

    /// <summary>Players whose mech waits for them (tests).</summary>
    public int Held => _holds.Count;

    public void Input(uint connectionId, ReadOnlySpan<byte> data)
    {
        switch (data[0])
        {
            case MechWire.HelloMessage when data.Length == 2:
                Join(connectionId, data[1]);
                break;
            case MechWire.ChooseMessage when data.Length == 2:
                if (MechOf(connectionId) is { } chooser)
                    Arena.Choose(chooser, data[1]);
                break;
            case MechWire.InputMessage:
                if (MechOf(connectionId) is { } mech && MechWire.ReadInput(data) is { } steps)
                    Arena.Queue(mech, steps);
                break;
        }
    }

    public void Left(uint connectionId)
    {
        if (!_viewers.Remove(connectionId, out var viewer) || viewer.MechId == 0)
            return;
        if (Arena.Find(viewer.MechId) is not { } mech)
            return;
        // Another tab of the same player that was only watching takes the mech over.
        foreach (var (id, other) in _viewers)
            if (other.Player == viewer.Player && other.MechId == 0)
            {
                Seat(id, other, mech);
                return;
            }
        if (_holdSeconds > 0)
        {
            _holds[viewer.Player] = new Hold { MechId = mech.Id, Left = _holdSeconds };
            Arena.Reseat(mech, uint.MaxValue); // nobody's connection, still a player's mech: it stands
            return;
        }
        Arena.Remove(mech.Id);
        FillBots();
    }

    public void Tick(float dt)
    {
        if (_holds.Count > 0)
        {
            foreach (var (player, hold) in _holds)
                if ((hold.Left -= dt) <= 0)
                    _expired.Add(player);
            foreach (var player in _expired)
                if (_holds.Remove(player, out var hold))
                    Arena.Remove(hold.MechId);
            if (_expired.Count > 0)
                FillBots();
            _expired.Clear();
        }

        if (Arena.Humans == 0)
            return; // asleep

        Arena.Tick(dt);
        if (++_ticks < _sendEvery && !Arena.MatchEnded && !Arena.MatchStarted)
            return;
        _ticks = 0;
        Flush();
    }

    public void Dispose()
    {
        _viewers.Clear();
        _holds.Clear();
    }

    private Mech? MechOf(uint connectionId)
        => _viewers.TryGetValue(connectionId, out var viewer) && viewer.MechId != 0 ? Arena.Find(viewer.MechId) : null;

    private void Join(uint connectionId, byte kind)
    {
        if (!_viewers.TryGetValue(connectionId, out var viewer))
            _viewers[connectionId] = viewer = new Viewer { Player = _context.PlayerOf(connectionId) };
        if (viewer.MechId != 0)
        {
            // A page that restarted: the same mech, maybe another kind for the next life.
            if (Arena.Find(viewer.MechId) is { } mine)
                Arena.Choose(mine, kind);
            Welcome(connectionId, viewer);
            return;
        }

        if (_holds.Remove(viewer.Player, out var hold) && Arena.Find(hold.MechId) is { } held)
        {
            Arena.Choose(held, kind);
            Seat(connectionId, viewer, held);
            return;
        }

        if (_viewers.Any(v => v.Key != connectionId && v.Value.Player == viewer.Player && v.Value.MechId != 0))
            viewer.Watching = MechWire.WatchOtherTab;
        else if (Arena.Humans >= MechArena.MaxMechs)
            viewer.Watching = MechWire.WatchFull;
        else
        {
            if (Arena.Humans == 0)
            {
                // Waking up: a fresh match with fresh bots.
                foreach (var sleeper in Arena.Mechs.Where(m => m.IsBot).ToList())
                    Arena.Remove(sleeper.Id);
                Arena.Restart();
                Arena.MatchStarted = false;
            }
            if (Arena.Mechs.Count >= MechArena.MaxMechs && Arena.Mechs.LastOrDefault(m => m.IsBot) is { } bot)
                Arena.Remove(bot.Id);
            var mech = Arena.Add(connectionId, _context.NameOf(connectionId), kind)!;
            viewer.MechId = mech.Id;
            viewer.Watching = MechWire.WatchNone;
            FillBots();
        }
        Welcome(connectionId, viewer);
    }

    /// <summary>A player's existing mech goes to this connection (another tab, or the player back).</summary>
    private void Seat(uint connectionId, Viewer viewer, Mech mech)
    {
        Arena.Reseat(mech, connectionId);
        Arena.Rename(mech, _context.NameOf(connectionId));
        viewer.MechId = mech.Id;
        viewer.Watching = MechWire.WatchNone;
        Welcome(connectionId, viewer);
    }

    /// <summary>A page that (re)started needs everything again.</summary>
    private void Welcome(uint connectionId, Viewer viewer)
    {
        _context.Send(connectionId, MechWire.Welcome(viewer.MechId, viewer.Watching, Arena.MatchNo));
        _context.Send(connectionId, MechWire.Roster(Arena));
        _context.Frame(MechWire.Frame(Arena), id => id == connectionId);
    }

    private void FillBots()
    {
        if (Arena.Humans == 0)
        {
            foreach (var bot in Arena.Mechs.Where(m => m.IsBot).ToList())
                Arena.Remove(bot.Id);
            return;
        }
        while (Arena.Mechs.Count < MechArena.MaxMechs)
        {
            var used = Arena.Mechs.Select(m => m.Name).ToHashSet();
            var free = BotNames.Where(n => !used.Contains(n)).ToArray();
            var name = free.Length > 0 ? free[_random.Next(free.Length)] : $"Бот {Arena.Mechs.Count + 1}";
            Arena.Add(0, name, (byte)_random.Next(Arena.Rules.Count));
        }
    }

    private bool Watches(uint clientId) => _viewers.ContainsKey(clientId);

    private void Flush()
    {
        if (Arena.MatchStarted)
        {
            Arena.MatchStarted = false;
            _context.SendWhere(MechWire.MatchStart(Arena), Watches);
        }
        if (Arena.RosterChanged)
        {
            Arena.RosterChanged = false;
            _context.SendWhere(MechWire.Roster(Arena), Watches);
        }
        if (MechWire.Effects(Arena) is { } effects)
            _context.SendWhere(effects, Watches);
        Arena.Hits.Clear();
        Arena.Impacts.Clear();
        Arena.Kills.Clear();
        Arena.Pickups.Clear();
        if (Arena.MatchEnded)
        {
            Arena.MatchEnded = false;
            _context.SendWhere(MechWire.Roster(Arena), Watches); // the final scores
            _context.SendWhere(MechWire.MatchEnd(Arena), Watches);
        }
        _context.Frame(MechWire.Frame(Arena), Watches);
    }
}

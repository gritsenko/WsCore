using WsServer.Games.Live;

namespace WsServer.Games.Mechs;

/// <summary>Voxel Mechs' server module on the live channel (slug <see cref="Slug"/>).</summary>
public sealed class MechsGame(GameServerOptions options, Leaderboards leaderboards) : ILiveGame
{
    public const string Slug = "voxel-mechs";
    string ILiveGame.Slug => Slug;

    public ILiveSession Open(LiveContext context) => new MechsSession(context, options, leaderboards);
}

/// <summary>
/// One arena in a game's room: pages that said hello watch it, and get a mech when there is
/// room (one per user — another tab watches). Bots fill the arena to <see cref="MechArena.MaxMechs"/>
/// while anybody plays, and make room for people. The arena sleeps while nobody plays and
/// starts a fresh match when somebody comes. Tick thread only.
/// </summary>
public sealed class MechsSession : ILiveSession
{
    public const string KillsBoard = "kills";
    private static readonly string[] BotNames =
        ["Ржавчина", "Болт", "Шестерня", "Гайка", "Поршень", "Клапан", "Домкрат", "Заклёпка", "Шуруп", "Тиски"];
    private const float NameRefreshSeconds = 1;

    private sealed class Viewer
    {
        public byte MechId;
        public uint UserId;
        public byte Watching;
    }

    private readonly LiveContext _context;
    private readonly Leaderboards _leaderboards;
    private readonly Dictionary<uint, Viewer> _viewers = new();
    private readonly int _sendEvery;
    private readonly Random _random;
    private int _ticks;
    private float _nameRefresh;
    private bool _boardTitled;

    public MechArena Arena { get; }

    public MechsSession(LiveContext context, GameServerOptions options, Leaderboards leaderboards)
    {
        _context = context;
        _leaderboards = leaderboards;
        _sendEvery = Math.Max(1, options.SnapshotSendEveryTicks);
        var seed = options.MechsSeed != 0 ? options.MechsSeed : System.Random.Shared.Next();
        _random = new Random(seed);
        Arena = new MechArena(seed);
    }

    public void Input(uint clientId, ReadOnlySpan<byte> data)
    {
        switch (data[0])
        {
            case MechWire.HelloMessage when data.Length == 2:
                Join(clientId, data[1]);
                break;
            case MechWire.ChooseMessage when data.Length == 2:
                if (MechOf(clientId) is { } chooser)
                    Arena.Choose(chooser, data[1]);
                break;
            case MechWire.InputMessage:
                if (MechOf(clientId) is { } mech && MechWire.ReadInput(data) is { } steps)
                    Arena.Queue(mech, steps);
                break;
        }
    }

    public void Left(uint clientId)
    {
        if (!_viewers.Remove(clientId, out var viewer))
            return;
        if (viewer.MechId == 0)
            return;
        Arena.Remove(viewer.MechId);
        // Another tab of the same user that was only watching takes over.
        if (viewer.UserId != 0)
            foreach (var (id, other) in _viewers)
                if (other.UserId == viewer.UserId && other.MechId == 0)
                {
                    Join(id, 0);
                    break;
                }
        FillBots();
    }

    public void Tick(float dt)
    {
        if (Arena.Humans == 0)
            return; // asleep

        _nameRefresh -= dt;
        if (_nameRefresh <= 0)
        {
            _nameRefresh = NameRefreshSeconds;
            foreach (var (id, viewer) in _viewers)
                if (viewer.MechId != 0 && Arena.Find(viewer.MechId) is { } mech)
                    Arena.Rename(mech, NameOf(id));
        }

        Arena.Tick(dt);
        if (Arena.MatchEnded)
            SubmitScores();
        if (++_ticks < _sendEvery && !Arena.MatchEnded && !Arena.MatchStarted)
            return;
        _ticks = 0;
        Flush();
    }

    public void Dispose() => _viewers.Clear();

    private Mech? MechOf(uint clientId)
        => _viewers.TryGetValue(clientId, out var viewer) && viewer.MechId != 0 ? Arena.Find(viewer.MechId) : null;

    private string NameOf(uint clientId)
    {
        var name = _context.NameOf(clientId);
        return string.IsNullOrWhiteSpace(name) ? "Гость" : name;
    }

    private void Join(uint clientId, byte kind)
    {
        if (!_viewers.TryGetValue(clientId, out var viewer))
            _viewers[clientId] = viewer = new Viewer();
        var userId = _context.UserOf(clientId)?.Id ?? 0;
        if (viewer.MechId == 0)
        {
            viewer.UserId = userId;
            var otherTab = userId != 0 && _viewers.Any(v => v.Key != clientId && v.Value.UserId == userId && v.Value.MechId != 0);
            if (otherTab)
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
                var mech = Arena.Add(clientId, NameOf(clientId), kind)!;
                viewer.MechId = mech.Id;
                viewer.Watching = MechWire.WatchNone;
                FillBots();
            }
        }
        else if (Arena.Find(viewer.MechId) is { } mine)
            Arena.Choose(mine, kind);

        // A page that (re)started needs everything again.
        _context.Send(clientId, MechWire.Welcome(viewer.MechId, viewer.Watching, Arena.MatchNo));
        _context.Send(clientId, MechWire.Roster(Arena));
        _context.Frame(MechWire.Frame(Arena), id => id == clientId);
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

    /// <summary>The best kills in a match go to the game's board (identified players).</summary>
    private void SubmitScores()
    {
        if (_context.Game is not { } game)
            return;
        foreach (var mech in Arena.Mechs)
        {
            if (mech.IsBot || mech.Kills <= 0 || _context.UserOf(mech.ClientId) is not { } user)
                continue;
            _leaderboards.Submit(game, user, KillsBoard, mech.Kills, null);
            if (_boardTitled)
                continue;
            _boardTitled = true;
            if (_leaderboards.BoardsOf(game.Id).FirstOrDefault(b => b.Name == KillsBoard) is { Title: "" })
                _leaderboards.Configure(game, KillsBoard, "Уничтожений за матч", null, null, null);
        }
    }
}

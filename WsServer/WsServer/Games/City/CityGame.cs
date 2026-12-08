using WsServer.Games.Live;

namespace WsServer.Games;

/// <summary>Voxel City's server module on the live channel (<c>/live/voxel-city</c>).</summary>
public sealed class CityGame(GameServerOptions options, CityProgress progress) : ILiveGame
{
    public const string Slug = "voxel-city";
    /// <summary>The board the page sends the total earned to, through the platform's Jam SDK.</summary>
    public const string EarnedBoard = "earned";
    string ILiveGame.Slug => Slug;

    public ILiveSession Open(LiveContext context) => new CitySession(context, options, progress);
}

/// <summary>
/// The city: connections that said hello watch it and get a car when there is one (one per
/// player — another tab of the same player watches, and takes the car over when the first one
/// goes; a full city watches until a car is free). A player whose connection drops keeps the
/// car (standing, with its order) for <see cref="GameServerOptions.CityHoldSeconds"/> and gets
/// it back on reconnecting. Progress is the player's (<see cref="CityProgress"/>). The city
/// sleeps while nobody drives. The simulation is <see cref="CityWorld"/>. Tick thread only.
/// </summary>
public sealed class CitySession : ILiveSession
{
    /// <summary>A car whose page sent no keys this long stops (the page does the same in its prediction).</summary>
    public const float KeysTimeoutSeconds = 0.4f;

    private sealed class Viewer
    {
        public string Player = string.Empty;
        /// <summary>Kept for a held car: the connection (and its name) is gone by the time it is told who left.</summary>
        public string Name = string.Empty;
        public byte Watching;
        /// <summary>What this page was last told about its player's progress.</summary>
        public CityProfile? SentProfile;
        public int SentRevision = -1;
        public bool SentDirty;
    }

    private sealed class Driving
    {
        public required CityDriver Driver;
        public byte Keys;
        public double LastInput;
    }

    /// <summary>A car whose player's connection dropped, waiting for them.</summary>
    private sealed class Hold
    {
        public uint CarId;
        public float Left;
    }

    private readonly LiveContext _context;
    private readonly CityProgress _progress;
    private readonly Dictionary<uint, Viewer> _viewers = new();
    private readonly Dictionary<uint, Driving> _seats = new();
    private readonly Dictionary<string, Hold> _holds = new(StringComparer.Ordinal);
    /// <summary>Names of the players of held cars (their connection is gone).</summary>
    private readonly Dictionary<uint, string> _heldNames = new();
    private readonly List<string> _expired = new();
    private readonly float _holdSeconds;
    private readonly int _sendEvery;
    private readonly Func<uint, string> _nameOf;
    private readonly Dictionary<CityRace, int> _sentRevision = new();
    private readonly HashSet<CityRace> _resultsSent = new();
    private readonly HashSet<uint> _audience = new();
    private readonly Func<uint, bool> _inCity;
    private double _clock;
    private int _ticks;

    public CityWorld World { get; }
    public CityStadium Stadium { get; }

    public CitySession(LiveContext context, GameServerOptions options, CityProgress progress)
    {
        _context = context;
        _progress = progress;
        _holdSeconds = (float)Math.Max(0, options.CityHoldSeconds);
        _sendEvery = Math.Max(1, options.SnapshotSendEveryTicks);
        _nameOf = id => _heldNames.TryGetValue(id, out var held) ? held : _context.NameOf(id);
        World = new CityWorld(options.CitySeed != 0 ? options.CitySeed : Random.Shared.Next());
        World.Notice = (driver, kind, amount, arg) =>
            _context.Send(driver.ClientId, CityWire.Notice(kind, amount, arg));
        Stadium = new CityStadium(options.CitySeed != 0 ? options.CitySeed + 7 : Random.Shared.Next())
        {
            Notice = (connection, kind, amount, arg) => _context.Send(connection, CityWire.Notice(kind, amount, arg)),
        };
        _inCity = id => _viewers.ContainsKey(id) && Stadium.RaceOf(id) == null;
    }

    /// <summary>Players whose car waits for them (tests).</summary>
    public int Held => _holds.Count;

    public void Input(uint connectionId, ReadOnlySpan<byte> data)
    {
        switch (data[0])
        {
            // In a race all 8 bits are keys (the weapons); in the city only the driving ones.
            case CityWire.KeysMessage when data.Length == 2
                && ((data[1] & ~CityWire.KeyMask) == 0 || Stadium.RaceOf(connectionId) != null):
                if (_seats.TryGetValue(connectionId, out var seat))
                {
                    seat.Keys = data[1];
                    seat.LastInput = _clock;
                }
                break;
            case CityWire.HelloMessage when data.Length == 1:
                Join(connectionId);
                break;
            case CityWire.ActionMessage when data.Length == 3:
                if (_seats.TryGetValue(connectionId, out var actor))
                {
                    if (data[1] >= CityAction.RaceEnter)
                        RaceAction(connectionId, actor.Driver, data[1], data[2]);
                    else if (!actor.Driver.Away)
                        World.Act(actor.Driver, data[1], data[2]);
                    Flush();
                }
                break;
        }
    }

    public void Left(uint connectionId)
    {
        if (!_viewers.Remove(connectionId, out var viewer))
            return;
        // A race goes on without the player (a bot drives the car); the car in the city is held as usual.
        Stadium.Leave(connectionId);
        if (!_seats.Remove(connectionId, out var seat))
        {
            Forget(viewer.Player);
            return;
        }
        // Another tab of the same player that was only watching takes the car over.
        foreach (var (id, other) in _viewers)
            if (other.Player == viewer.Player && !_seats.ContainsKey(id) && other.Watching == CityWire.WatchOtherTab)
            {
                Seat(id, other, seat.Driver, connectionId);
                return;
            }
        if (_holdSeconds > 0 && viewer.Player.Length > 0)
        {
            seat.Driver.Keys = 0;
            _holds[viewer.Player] = new Hold { CarId = connectionId, Left = _holdSeconds };
            _heldNames[connectionId] = viewer.Name;
            return;
        }
        World.Remove(connectionId);
        Forget(viewer.Player);
        SeatWaiting();
    }

    public void Tick(float dt)
    {
        _clock += dt;
        if (_holds.Count > 0)
        {
            foreach (var (player, hold) in _holds)
                if ((hold.Left -= dt) <= 0)
                    _expired.Add(player);
            foreach (var player in _expired)
                if (_holds.Remove(player, out var hold))
                {
                    _heldNames.Remove(hold.CarId);
                    World.Remove(hold.CarId);
                    Forget(player);
                }
            if (_expired.Count > 0)
                SeatWaiting();
            _expired.Clear();
        }

        if (World.Drivers.Count == 0)
            return; // asleep until somebody drives

        foreach (var (id, seat) in _seats)
        {
            var keys = _clock - seat.LastInput <= KeysTimeoutSeconds ? seat.Keys : (byte)0;
            if (seat.Driver.Away)
                Stadium.RaceOf(id)?.SetKeys(id, keys);
            else
                seat.Driver.Keys = (byte)(keys & CityWire.KeyMask);
        }
        World.Tick(dt);
        var send = ++_ticks >= _sendEvery;
        if (send)
            _ticks = 0;
        TickStadium(dt, send);
        Flush();

        if (!send)
            return;
        _context.Frame(CityWire.Frame(World, _nameOf), _inCity);
    }

    // ---- the stadium ------------------------------------------------------------------------

    private void RaceAction(uint connectionId, CityDriver driver, byte action, byte arg)
    {
        var race = Stadium.RaceOf(connectionId);
        switch (action)
        {
            case CityAction.RaceEnter:
                if (race != null || driver.Away)
                    return;
                if (driver.Order != null)
                {
                    Tell(connectionId, CityNotice.RaceHasOrder, 0, driver.Order.Kind);
                    return;
                }
                if (!CityWorld.AtStadium(driver))
                {
                    Tell(connectionId, CityNotice.NotAtStadium, 0, 0);
                    return;
                }
                race = Stadium.Enter(connectionId, _context.NameOf(connectionId), driver.Profile, driver.Color);
                if (race == null)
                    return;
                World.Park(driver);
                _sentRevision.Remove(race);
                break;
            case CityAction.RaceLeave:
                if (race == null)
                    return;
                Stadium.Leave(connectionId);
                Back(connectionId, driver);
                break;
            case CityAction.RaceStartNow:
                race?.StartNow(connectionId);
                break;
            case CityAction.BuyWeapon or CityAction.BuyArmor or CityAction.BuyAmmo:
                // At the gate, or in the lobby before the start.
                if (!(race is { Phase: RacePhase.Gathering } || CityWorld.AtStadium(driver)))
                {
                    Tell(connectionId, CityNotice.NotAtStadium, 0, 0);
                    return;
                }
                var (kind, amount, what) = Stadium.Buy(driver.Profile, action, arg);
                if (kind != 0)
                    Tell(connectionId, kind, amount, what);
                break;
        }
    }

    private void Tell(uint connectionId, byte kind, int amount, byte arg) =>
        _context.Send(connectionId, CityWire.Notice(kind, amount, arg));

    /// <summary>A player's car is back in the city (the race over, or left): out of the stadium's gate.</summary>
    private void Back(uint connectionId, CityDriver driver)
    {
        World.Unpark(driver);
        _context.Send(connectionId, CityWire.RaceState(null));
    }

    private void TickStadium(float dt, bool send)
    {
        if (Stadium.Races.Count == 0)
            return;
        foreach (var released in Stadium.Tick(dt))
            if (_seats.TryGetValue(released, out var seat))
                Back(released, seat.Driver);
        foreach (var race in Stadium.Races)
        {
            _audience.Clear();
            foreach (var racer in race.Racers)
                if (!racer.IsBot && !racer.Left && _viewers.ContainsKey(racer.Id))
                    _audience.Add(racer.Id);
            if (_audience.Count == 0)
                continue;
            if (!_sentRevision.TryGetValue(race, out var revision) || revision != race.Revision)
            {
                _sentRevision[race] = race.Revision;
                var state = CityWire.RaceState(race);
                foreach (var id in _audience)
                    _context.Send(id, state);
            }
            if (race.Phase == RacePhase.Results && _resultsSent.Add(race))
            {
                var results = CityWire.RaceResults(race);
                foreach (var id in _audience)
                    _context.Send(id, results);
            }
            if (!send || race.Phase == RacePhase.Gathering)
                continue;
            foreach (var racer in race.Racers)
                if (racer.Dirty && _audience.Contains(racer.Id))
                {
                    racer.Dirty = false;
                    _context.Send(racer.Id, CityWire.RaceSelf(race, racer));
                }
            _context.Frame(CityWire.RaceFrame(race), _audience.Contains);
        }
        // Forget what was sent about races that are gone.
        if (_sentRevision.Count > Stadium.Races.Count)
            foreach (var gone in _sentRevision.Keys.Where(r => !Stadium.Races.Contains(r)).ToArray())
            {
                _sentRevision.Remove(gone);
                _resultsSent.Remove(gone);
            }
    }

    public void Dispose()
    {
        _viewers.Clear();
        _seats.Clear();
        _holds.Clear();
    }

    private void Join(uint connectionId)
    {
        if (!_viewers.TryGetValue(connectionId, out var viewer))
            _viewers[connectionId] = viewer = new Viewer
            {
                Player = _context.PlayerOf(connectionId),
                Name = _context.NameOf(connectionId),
            };
        // A page that restarted (or said hello twice) needs everything again.
        viewer.SentProfile = null;
        if (_seats.ContainsKey(connectionId))
        {
            Welcome(connectionId, viewer);
            return;
        }

        if (_holds.Remove(viewer.Player, out var hold) && World.Find(hold.CarId) is { } held)
        {
            _heldNames.Remove(hold.CarId);
            Seat(connectionId, viewer, held, hold.CarId);
            return;
        }

        if (Drives(viewer.Player, connectionId))
            viewer.Watching = CityWire.WatchOtherTab;
        else if (World.Spawn(connectionId, _progress.Of(viewer.Player)) is { } driver)
        {
            _seats[connectionId] = new Driving { Driver = driver, LastInput = _clock };
            viewer.Watching = CityWire.WatchNone;
        }
        else
            viewer.Watching = CityWire.WatchFull;
        Welcome(connectionId, viewer);
    }

    /// <summary>A player's existing car goes to this connection (another tab, or the player back).</summary>
    private void Seat(uint connectionId, Viewer viewer, CityDriver driver, uint from)
    {
        World.Rekey(from, connectionId);
        // The player left the race when the connection went: the car comes back to the city.
        if (driver.Away && Stadium.RaceOf(connectionId) == null)
            World.Unpark(driver);
        driver.Dirty = true;
        _seats[connectionId] = new Driving { Driver = driver, LastInput = _clock };
        viewer.Watching = CityWire.WatchNone;
        viewer.SentProfile = null;
        Welcome(connectionId, viewer);
    }

    /// <summary>Pages that waited for a free car (a full city) get one now, if there is one.</summary>
    private void SeatWaiting()
    {
        foreach (var (id, viewer) in _viewers)
        {
            if (viewer.Watching != CityWire.WatchFull || _seats.ContainsKey(id))
                continue;
            if (Drives(viewer.Player, id))
            {
                viewer.Watching = CityWire.WatchOtherTab;
                Welcome(id, viewer);
                continue;
            }
            if (World.Spawn(id, _progress.Of(viewer.Player)) is not { } driver)
                return;
            _seats[id] = new Driving { Driver = driver, LastInput = _clock };
            viewer.Watching = CityWire.WatchNone;
            viewer.SentProfile = null;
            Welcome(id, viewer);
        }
    }

    private bool Drives(string player, uint except)
    {
        if (_holds.ContainsKey(player))
            return true;
        foreach (var (id, seat) in _seats)
            if (id != except && _viewers.TryGetValue(id, out var v) && v.Player == player)
                return true;
        return false;
    }

    /// <summary>A player gone from the city: an empty profile need not stay in memory.</summary>
    private void Forget(string player)
    {
        if (_holds.ContainsKey(player))
            return;
        foreach (var viewer in _viewers.Values)
            if (viewer.Player == player)
                return;
        _progress.Forget(player);
    }

    private void Welcome(uint connectionId, Viewer viewer)
    {
        _context.Send(connectionId, CityWire.Welcome(_seats.ContainsKey(connectionId) ? connectionId : 0, viewer.Watching));
        Flush();
        _context.Frame(CityWire.Frame(World, _nameOf), id => id == connectionId);
    }

    /// <summary>Stores what changed and tells each page its player's state when it did.</summary>
    private void Flush()
    {
        foreach (var seat in _seats.Values)
        {
            var profile = seat.Driver.Profile;
            if (profile.SavedRevision != profile.Revision)
            {
                _progress.Save(profile);
                profile.SavedRevision = profile.Revision;
            }
        }

        foreach (var (id, viewer) in _viewers)
        {
            if (viewer.Player.Length == 0)
                continue;
            // The driver's own page, or a tab of the same player watching: the same progress
            // (the order and its clock are only the driving page's).
            var driver = _seats.TryGetValue(id, out var seat) ? seat.Driver : null;
            var profile = driver?.Profile ?? _progress.Of(viewer.Player);
            if (viewer.SentProfile == profile && viewer.SentRevision == profile.Revision && driver is not { Dirty: true })
                continue;
            viewer.SentProfile = profile;
            viewer.SentRevision = profile.Revision;
            _context.Send(id, CityWire.Profile(profile, driver));
        }
        foreach (var seat in _seats.Values)
            seat.Driver.Dirty = false;
    }
}

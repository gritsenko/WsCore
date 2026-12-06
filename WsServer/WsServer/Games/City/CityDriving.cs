using System.Diagnostics;
using Game.ServerLogic.Games.Events;
using WsServer.Abstract;
using WsServer.Rooms;
using WsServer.Sessions;

namespace WsServer.Games;

/// <summary>
/// Voxel City in the portal's room: who drives (the room's members that send keys), whose
/// progress each car carries, and what every page is sent. The simulation itself is
/// <see cref="CityWorld"/>. Tick thread only.
/// </summary>
public sealed class CityDriving(
    GameCatalog catalog, RoomManager rooms, IGameMessenger messenger, GameServerOptions options,
    SessionManager sessions, CityProgress progress, Leaderboards leaderboards)
{
    public const string Slug = "voxel-city";
    /// <summary>The board the total earned goes to (identified drivers).</summary>
    public const string EarnedBoard = "earned";
    private const int InputMask = 31;
    private const byte TimedSnapshotsFlag = 32;
    /// <summary>The page understands <see cref="CityFrameEvent"/> — and gets nothing else.</summary>
    private const byte FramesFlag = 64;

    private sealed class Seat
    {
        public required CityDriver Driver;
        public byte Keys;
        public bool TimedSnapshots;
        public long LastInput;
        /// <summary>Whose progress the car carries now (0 = nobody's: an anonymous connection).</summary>
        public uint UserId;
        public CityProfile? SentProfile;
        public int SentRevision;
    }

    /// <summary>What a watching page of an identified user was last told about its progress.</summary>
    private sealed class Watcher
    {
        public CityProfile? SentProfile;
        public int SentRevision;
    }

    private readonly Dictionary<uint, Seat> _seats = new();
    private readonly Dictionary<uint, Watcher> _watchers = new();
    /// <summary>Room members that asked for frames. Sticky, like the timed flag: the page probes with it.</summary>
    private readonly HashSet<uint> _frames = new();
    private readonly List<uint> _gone = new();
    private readonly float _step = Math.Clamp(options.TickIntervalMs / 1000f, 0.001f, 0.05f);
    private readonly int _snapshotEveryTicks = Math.Max(1, options.SnapshotSendEveryTicks);
    private string? _gameId;
    private int _ticksSinceSnapshot;
    private bool _boardTitled;

    /// <summary>The running simulation (null until somebody drives).</summary>
    public CityWorld? World { get; private set; }

    public void Drive(uint clientId, string? gameId, byte keys)
    {
        if (gameId is null || (keys & ~(InputMask | TimedSnapshotsFlag | FramesFlag)) != 0 ||
            Playing(clientId, gameId) is null)
            return;

        if (_gameId != gameId || World == null)
            Open(gameId);
        if ((keys & FramesFlag) != 0)
            _frames.Add(clientId);

        if (_seats.TryGetValue(clientId, out var seat) && !Rebind(clientId, seat))
        {
            Unseat(clientId);
            seat = null;
        }
        if (seat == null)
        {
            var user = sessions.Get(clientId)?.User;
            // One car per user: a second tab watches (frames and the profile) until the first
            // leaves. Two cars would share the model and the damage, and carry two orders.
            if (user != null && Drives(user.Id))
                return;
            var profile = user != null ? progress.Of(user.Id) : new CityProfile();
            // A full city: the page watches as well.
            if (World!.Spawn(clientId, profile) is not { } driver)
                return;
            seat = new Seat { Driver = driver, UserId = user?.Id ?? 0 };
            _seats.Add(clientId, seat);
        }

        seat.Keys = (byte)(keys & InputMask);
        // Keep the original payloads for pages opened before this server release.
        seat.TimedSnapshots |= (keys & TimedSnapshotsFlag) != 0;
        seat.Driver.Plays |= (keys & FramesFlag) != 0;
        seat.LastInput = Stopwatch.GetTimestamp();
    }

    /// <summary>The garage and the order (<see cref="Game.ServerLogic.Games.Requests.CityActionRequest"/>).</summary>
    public void Act(uint clientId, string? gameId, byte action, byte arg)
    {
        if (gameId is null || gameId != _gameId || World is not { } world || Playing(clientId, gameId) is null ||
            !_seats.TryGetValue(clientId, out var seat))
            return;
        // Whose car this is now, before anything is bought or cancelled with it.
        if (Rebind(clientId, seat))
            world.Act(seat.Driver, action, arg);
        else
            Unseat(clientId);
        Flush();
    }

    public void Tick()
    {
        if (_seats.Count == 0 || _gameId is null || World is not { } world)
            return;
        var game = catalog.Find(_gameId);
        if (game is null || game.Game.Slug != Slug || rooms.GetRoom(game.RoomId) is not { } room)
        {
            Close();
            return;
        }

        foreach (var id in _seats.Keys)
            if (!room.Clients.ContainsKey(id))
                _gone.Add(id);
        foreach (var (id, seat) in _seats)
        {
            if (_gone.Contains(id))
                continue;
            if (!Rebind(id, seat))
                _gone.Add(id);
            // A page that went silent lets go of the keys (it does the same in its prediction).
            seat.Driver.Keys = Stopwatch.GetElapsedTime(seat.LastInput).TotalSeconds <= 0.4 ? seat.Keys : (byte)0;
        }
        foreach (var id in _gone)
            Unseat(id);
        _gone.Clear();
        _room = room;
        _frames.RemoveWhere(_leftRoom ??= id => _room?.Clients.ContainsKey(id) != true);
        if (_seats.Count == 0)
        {
            Flush(); // somebody may have just become a watcher
            return;  // the city sleeps until somebody drives again
        }
        world.Tick(_step);
        Flush();

        if (++_ticksSinceSnapshot < _snapshotEveryTicks)
            return;
        _ticksSinceSnapshot = 0;
        if (_frames.Count > 0)
            messenger.BroadcastRoomSnapshot(room.Id, Frame(world, game.Id, room), _frames.Contains);

        // Pages from before the frames (and watchers that never asked for them) get the old snapshots.
        if (room.Clients.Count <= _frames.Count)
            return;
        var cars = new List<CityCarState>(_seats.Count);
        foreach (var (id, seat) in _seats)
        {
            cars.Add(new CityCarState
            {
                ClientId = id,
                Name = room.GetClient(id)?.Name ?? string.Empty,
                X = seat.Driver.X,
                Z = seat.Driver.Z,
                Heading = seat.Driver.Heading,
                Speed = seat.Driver.Speed,
                Color = seat.Driver.Color
            });
        }
        messenger.BroadcastRoomSnapshot(room.Id, new CityTimedSnapshotEvent
        {
            GameId = game.Id,
            ServerTimeMs = world.TimeMs,
            Cars = cars
        }, id => !_frames.Contains(id) && PrefersTimedSnapshots(id));
        messenger.BroadcastRoomSnapshot(room.Id, new CitySnapshotEvent { GameId = game.Id, Cars = cars },
            id => !_frames.Contains(id) && !PrefersTimedSnapshots(id));
    }

    private GameView? Playing(uint clientId, string gameId) =>
        catalog.Find(gameId) is { Current: not null } game && game.Id == gameId && game.Game.Slug == Slug &&
        rooms.GetClientRoom(clientId)?.Id == game.RoomId
            ? game
            : null;

    private void Open(string gameId)
    {
        Close();
        _gameId = gameId;
        var world = new CityWorld(options.CitySeed != 0 ? options.CitySeed : Random.Shared.Next());
        world.Notice = (driver, kind, amount, arg) =>
        {
            if (driver.Plays)
                messenger.Send(driver.ClientId, new CityNoticeEvent { GameId = gameId, Kind = kind, Amount = amount, Arg = arg });
        };
        world.Delivered = SubmitEarned;
        World = world;
    }

    private void Close()
    {
        _seats.Clear();
        _watchers.Clear();
        _frames.Clear();
        _gameId = null;
        _ticksSinceSnapshot = 0;
        World = null;
    }

    private bool PrefersTimedSnapshots(uint clientId) =>
        _seats.TryGetValue(clientId, out var seat) && seat.TimedSnapshots;

    private Room? _room;
    private Predicate<uint>? _leftRoom;

    private bool Drives(uint userId)
    {
        foreach (var seat in _seats.Values)
            if (seat.UserId == userId)
                return true;
        return false;
    }

    private void Unseat(uint clientId)
    {
        _seats.Remove(clientId);
        World?.Remove(clientId);
    }

    /// <summary>
    /// Follows the connection's user. A change takes the order off the car (a delivery
    /// prepared under one account never pays another) and brings the progress along: an
    /// anonymous drive is added to the user's, a logout starts empty. False = the user
    /// already drives on another connection, so this one gives up its car.
    /// </summary>
    private bool Rebind(uint clientId, Seat seat)
    {
        var userId = sessions.Get(clientId)?.User?.Id ?? 0;
        if (userId == seat.UserId)
            return true;
        var driver = seat.Driver;
        World?.Drop(driver);
        var drivesAlready = userId != 0 && Drives(userId);
        driver.Profile = userId == 0 ? new CityProfile()
            : seat.UserId == 0 ? progress.Merge(userId, driver.Profile)
            : progress.Of(userId);
        seat.UserId = userId;
        driver.Dirty = true;
        return !drivesAlready;
    }

    /// <summary>Stores what changed and tells each page its own state when it did.</summary>
    private void Flush()
    {
        if (World is null || _gameId is not { } gameId)
            return;
        foreach (var (id, seat) in _seats)
        {
            var driver = seat.Driver;
            var profile = driver.Profile;
            // Only a page that plays: one from before the gameplay does not know the message.
            if (driver.Plays && (driver.Dirty || seat.SentProfile != profile || seat.SentRevision != profile.Revision))
            {
                driver.Dirty = false;
                seat.SentProfile = profile;
                seat.SentRevision = profile.Revision;
                messenger.Send(id, Profile(profile, driver, gameId));
            }
            if (profile.SavedRevision != profile.Revision)
            {
                // Marked only once queued: a failed save is tried again on the next flush.
                progress.Save(profile);
                profile.SavedRevision = profile.Revision;
            }
        }

        // Watching pages of identified users (a second tab, a full city) see the progress too.
        foreach (var id in _frames)
        {
            if (_seats.ContainsKey(id))
            {
                _watchers.Remove(id);
                continue;
            }
            if (sessions.Get(id)?.User is not { } user)
                continue;
            if (!_watchers.TryGetValue(id, out var watcher))
                _watchers[id] = watcher = new Watcher();
            var profile = progress.Of(user.Id);
            if (watcher.SentProfile == profile && watcher.SentRevision == profile.Revision)
                continue;
            watcher.SentProfile = profile;
            watcher.SentRevision = profile.Revision;
            messenger.Send(id, Profile(profile, null, gameId));
        }
    }

    private static CityProfileEvent Profile(CityProfile profile, CityDriver? driver, string gameId)
    {
        var order = driver?.Order;
        return new CityProfileEvent
        {
            GameId = gameId,
            Money = profile.Money,
            OwnedCars = profile.Owned,
            SelectedCar = profile.Selected,
            Damage = [.. profile.Damage],
            Saved = profile.UserId != 0,
            OrderId = order?.Id ?? 0,
            OrderKind = order?.Kind ?? 0,
            OrderX = order?.ToX ?? 0,
            OrderZ = order?.ToZ ?? 0,
            OrderReward = order != null ? CityOrders.PayNow(order, profile.Streak) : 0,
            OrderDeadlineMs = order?.DeadlineMs ?? 0,
            OrderTipMs = order?.TipMs ?? 0,
            Quality = (byte)(order?.Quality ?? 100),
            Streak = (byte)Math.Min(byte.MaxValue, profile.Streak),
            Deliveries = profile.Deliveries,
            CooldownUntilMs = driver?.CooldownUntilMs ?? 0,
        };
    }

    private void SubmitEarned(CityDriver driver)
    {
        if (driver.Profile.UserId == 0 || _gameId is null || catalog.Find(_gameId) is not { } game ||
            sessions.Get(driver.ClientId)?.User is not { } user || user.Id != driver.Profile.UserId)
            return;
        // Refusals (written too fast, the board limit) are fine: the next delivery sends the total again.
        leaderboards.Submit(game, user, EarnedBoard, driver.Profile.Earned, null);
        if (_boardTitled)
            return;
        _boardTitled = true;
        if (leaderboards.BoardsOf(game.Id).FirstOrDefault(b => b.Name == EarnedBoard) is { Title: "" })
            leaderboards.Configure(game, EarnedBoard, "Заработано", null, null, null);
    }

    private static CityFrameEvent Frame(CityWorld world, string gameId, Room room)
    {
        var frame = new CityFrameEvent { GameId = gameId, ServerTimeMs = world.TimeMs };
        foreach (var driver in world.Drivers)
        {
            frame.Cars.Add(new CityDriverState
            {
                ClientId = driver.ClientId,
                Name = room.GetClient(driver.ClientId)?.Name ?? string.Empty,
                X = driver.X,
                Z = driver.Z,
                Heading = driver.Heading,
                Speed = driver.Speed,
                Color = driver.Color,
                Model = driver.Model,
                Damage = driver.Damage,
                Cargo = driver.Order?.Kind ?? 0,
            });
        }
        foreach (var npc in world.Traffic.Cars)
        {
            frame.Traffic.Add(new CityNpcState
            {
                Id = npc.Id, X = npc.X, Z = npc.Z, Heading = npc.Heading, Speed = npc.Speed,
                Color = npc.Color, Ghost = npc.Ghost,
            });
        }
        foreach (var walker in world.Walkers.Walkers)
        {
            frame.Walkers.Add(new CityWalkerState
            {
                Id = walker.Id, X = walker.X, Z = walker.Z, Heading = walker.Heading,
                State = walker.State, Look = walker.Look,
            });
        }
        foreach (var order in world.Orders.Free)
        {
            frame.Orders.Add(new CityOrderSpot { Id = order.Id, Kind = order.Kind, X = order.X, Z = order.Z, Reward = order.Reward });
            // A free passenger stands at the curb waiting (nobody can run into this one).
            if (order.Kind == CityOrder.Passenger)
            {
                frame.Walkers.Add(new CityWalkerState
                {
                    Id = (ushort)(1000 + order.Id % 60000),
                    X = order.X,
                    Z = order.Z,
                    Heading = CityOrders.FacingRoad(order.X, order.Z),
                    State = CityWalkers.WaitingForTaxi,
                    Look = (byte)(order.Id * 37),
                });
            }
        }
        return frame;
    }
}

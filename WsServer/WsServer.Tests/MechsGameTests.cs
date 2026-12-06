using Game.ServerLogic.Account.Events;
using Game.ServerLogic.Account.Requests;
using Game.ServerLogic.Games.Events;
using Game.ServerLogic.Games.Requests;
using Game.ServerLogic.Presence.Events;
using Game.ServerLogic.Presence.Requests;
using Game.ServerLogic.Rooms.Events;
using Game.ServerLogic.Rooms.Requests;
using WsServer.Games;
using WsServer.Games.Live;
using WsServer.Games.Mechs;
using WsServer.Sessions;

namespace WsServer.Tests;

/// <summary>Voxel Mechs on the real server: who plays, who watches, bots, input, leaving, the board.</summary>
public class MechsGameTests
{
    private static ServerHarness NewHarness() => new(o =>
    {
        o.AdminLogins = ["boss"];
        o.GamesOrigin = "https://play.example";
        o.LeaderboardWriteCooldownSeconds = 0;
        o.MechsSeed = 5;
    });

    private static async Task<(RecordingConnection Conn, uint UserId)> Join(ServerHarness h, string name, string? login = null,
        string? key = null)
    {
        var conn = await h.Connect();
        await h.Request(conn, new IdentifyRequest { UserKey = key ?? $"{name.ToLowerInvariant()}-key-0123456789abcdef", Name = name });
        var userId = h.Events<PresenceSnapshotEvent>(conn).Single().YourUserId;
        if (login != null)
        {
            await h.Request(conn, new ClaimAccountRequest { Login = login, Password = "correct horse" });
            await TestSupport.WaitUntil(() => h.Events<AccountResultEvent>(conn).Any(e => e.Success));
        }
        return (conn, userId);
    }

    private static Task<GameView> Publish(ServerHarness h, uint adminId) => h.Server.RunOnTickAsync(() =>
    {
        var catalog = h.Service<GameCatalog>();
        var admin = h.Service<UserDirectory>().FindById(adminId)!;
        var game = catalog.Create(admin, new GameFields(Title: "Voxel Mechs", Slug: MechsGame.Slug));
        var (release, _) = catalog.ReserveRelease(admin, game.Id);
        catalog.CommitRelease(admin, game.Id, release, new UnpackedBuild("index.html", 1, 1, []), null, null);
        return catalog.SetPublic(admin, game.Id, true);
    });

    private static async Task Hello(ServerHarness h, RecordingConnection conn, GameView game, byte kind = 1)
    {
        await h.Request(conn, new JoinRoomRequest(game.RoomId));
        Assert.Contains(h.Events<JoinRoomResultEvent>(conn), e => e.RoomId == game.RoomId && e.Success);
        await h.Request(conn, new GameInputRequest { GameId = game.Id, Data = [MechWire.HelloMessage, kind] });
    }

    private static byte[][] Data(ServerHarness h, RecordingConnection conn, byte kind)
        => h.Events<GameDataEvent>(conn).Select(e => e.Data).Where(d => d[0] == kind).ToArray();

    private static Task<T> OnArena<T>(ServerHarness h, GameView game, Func<MechArena, T> read) => h.Server.RunOnTickAsync(() =>
        read(((MechsSession)h.Service<LiveGames>().SessionOf(game.Id)!).Arena));

    [Fact]
    public async Task A_Player_Gets_A_Mech_Bots_Fill_The_Arena_And_Frames_Arrive()
    {
        await using var h = NewHarness();
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId);
        var (ann, _) = await Join(h, "Ann");
        await Hello(h, ann, game, kind: 2);

        var welcome = Data(h, ann, MechWire.WelcomeMessage).Single();
        Assert.NotEqual(0, welcome[1]);
        Assert.Equal(MechWire.WatchNone, welcome[2]);
        var (humans, bots, kind) = await OnArena(h, game, a => (a.Humans, a.Bots, a.Find(welcome[1])!.Kind));
        Assert.Equal((1, MechArena.MaxMechs - 1, (byte)2), (humans, bots, kind));
        Assert.NotEmpty(Data(h, ann, MechWire.RosterMessage));
        var frame = await h.WaitFor<GameFrameEvent>(ann);
        Assert.Equal(MechWire.FrameMessage, frame.Data[0]);
        Assert.Equal(MechArena.MaxMechs, frame.Data[13]); // the mech count after the header

        var (bob, _) = await Join(h, "Bob");
        await Hello(h, bob, game);
        Assert.Equal((2, MechArena.MaxMechs - 2), await OnArena(h, game, a => (a.Humans, a.Bots)));
    }

    [Fact]
    public async Task Input_Steps_Walk_The_Mech_And_Are_Acknowledged()
    {
        await using var h = NewHarness();
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId);
        var (ann, _) = await Join(h, "Ann");
        await Hello(h, ann, game);
        var id = Data(h, ann, MechWire.WelcomeMessage).Single()[1];
        var (x0, z0) = await OnArena(h, game, a => (a.Find(id)!.X, a.Find(id)!.Z));

        // Towards the centre, whichever spawn it got.
        var mx = (sbyte)(x0 > 0 ? -127 : 127);
        for (ushort seq = 1; seq <= 20; seq++)
        {
            await h.Request(ann, new GameInputRequest
            {
                GameId = game.Id,
                Data = [MechWire.InputMessage, 1, (byte)seq, (byte)(seq >> 8), (byte)mx, 0, 0, 0, 0],
            });
        }
        await h.Settle();
        var (x1, ack) = await OnArena(h, game, a => (a.Find(id)!.X, a.Find(id)!.Ack));
        Assert.True(MathF.Abs(x1 - x0) > 0.5f, $"{x0} → {x1}");
        Assert.Equal(20, ack);
    }

    [Fact]
    public async Task A_Second_Tab_Of_The_Same_User_Watches_Until_The_First_Leaves()
    {
        await using var h = NewHarness();
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId);
        var (tab1, _) = await Join(h, "Ann");
        var (tab2, _) = await Join(h, "Ann");
        await Hello(h, tab1, game);
        await Hello(h, tab2, game);
        var watch = Data(h, tab2, MechWire.WelcomeMessage).Single();
        Assert.Equal((0, MechWire.WatchOtherTab), (watch[1], watch[2]));
        await h.WaitFor<GameFrameEvent>(tab2); // watchers see the arena

        await h.Disconnect(tab1);
        await h.Settle();
        var welcomes = Data(h, tab2, MechWire.WelcomeMessage);
        Assert.Equal(2, welcomes.Length);
        Assert.NotEqual(0, welcomes[1][1]);
        Assert.Equal(1, await OnArena(h, game, a => a.Humans));
    }

    [Fact]
    public async Task The_Last_Player_Leaving_Takes_The_Bots_Along()
    {
        await using var h = NewHarness();
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId);
        var (ann, _) = await Join(h, "Ann");
        await Hello(h, ann, game);
        await h.Request(ann, new JoinRoomRequest("lobby"));
        await h.Settle();
        Assert.Equal(0, await OnArena(h, game, a => a.Mechs.Count));
    }

    [Fact]
    public async Task Kills_Of_A_Match_Go_To_The_Board_Of_Identified_Players()
    {
        await using var h = NewHarness();
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId);
        var (ann, _) = await Join(h, "Ann", "ann");
        await Hello(h, ann, game);
        var id = Data(h, ann, MechWire.WelcomeMessage).Single()[1];
        await OnArena(h, game, a =>
        {
            a.Find(id)!.Kills = 4;
            a.EndMatchNow();
            return true;
        });
        await TestSupport.WaitUntil(() => Data(h, ann, MechWire.MatchEndMessage).Length > 0);
        var board = h.Service<Leaderboards>().BoardsOf(game.Id).Single(b => b.Name == MechsSession.KillsBoard);
        Assert.Equal("Уничтожений за матч", board.Title);
    }
}

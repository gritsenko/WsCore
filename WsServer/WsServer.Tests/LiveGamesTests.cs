using System.Collections.Concurrent;
using Game.ServerLogic.Account.Events;
using Game.ServerLogic.Account.Requests;
using Game.ServerLogic.Games.Events;
using Game.ServerLogic.Games.Requests;
using Game.ServerLogic.Presence.Events;
using Game.ServerLogic.Presence.Requests;
using Game.ServerLogic.Rooms.Events;
using Game.ServerLogic.Rooms.Requests;
using Microsoft.Extensions.DependencyInjection;
using WsServer.Games;
using WsServer.Games.Live;
using WsServer.Sessions;

namespace WsServer.Tests;

/// <summary>
/// The generic channel between portal games and their server modules: input reaches the
/// module of the game's slug only from its room, sessions hear who left and are closed,
/// and what they send arrives as GameDataEvent / GameFrameEvent.
/// </summary>
public class LiveGamesTests
{
    private const string Slug = "echo-game";

    /// <summary>A module that records everything and echoes input back (data + frame).</summary>
    private sealed class EchoGame : ILiveGame
    {
        public string Slug => LiveGamesTests.Slug;
        public readonly ConcurrentQueue<string> Log = new();
        public int Opened, Disposed, Ticks;

        public ILiveSession Open(LiveContext context)
        {
            Interlocked.Increment(ref Opened);
            return new Session(this, context);
        }

        private sealed class Session(EchoGame game, LiveContext context) : ILiveSession
        {
            public void Input(uint clientId, ReadOnlySpan<byte> data)
            {
                game.Log.Enqueue($"in {clientId} {data.Length}");
                var copy = data.ToArray();
                context.Send(clientId, copy);
                context.Frame(copy, id => id == clientId);
            }

            public void Left(uint clientId) => game.Log.Enqueue($"left {clientId}");
            public void Tick(float dt) => Interlocked.Increment(ref game.Ticks);
            public void Dispose() => Interlocked.Increment(ref game.Disposed);
        }
    }

    private static (ServerHarness H, EchoGame Game) NewHarness()
    {
        var echo = new EchoGame();
        var h = new ServerHarness(o =>
        {
            o.AdminLogins = ["boss"];
            o.GamesOrigin = "https://play.example";
        }, services => services.AddSingleton<ILiveGame>(echo));
        return (h, echo);
    }

    private static async Task<(RecordingConnection Conn, uint UserId)> Join(ServerHarness h, string name, string? login = null)
    {
        var conn = await h.Connect();
        await h.Request(conn, new IdentifyRequest { UserKey = $"{name.ToLowerInvariant()}-key-0123456789abcdef", Name = name });
        var userId = h.Events<PresenceSnapshotEvent>(conn).Single().YourUserId;
        if (login != null)
        {
            await h.Request(conn, new ClaimAccountRequest { Login = login, Password = "correct horse" });
            await TestSupport.WaitUntil(() => h.Events<AccountResultEvent>(conn).Any(e => e.Success));
        }
        return (conn, userId);
    }

    private static Task<GameView> Publish(ServerHarness h, uint adminId, string slug, bool isPublic = true) =>
        h.Server.RunOnTickAsync(() =>
        {
            var catalog = h.Service<GameCatalog>();
            var admin = h.Service<UserDirectory>().FindById(adminId)!;
            var game = catalog.Create(admin, new GameFields(Title: slug, Slug: slug));
            var (release, _) = catalog.ReserveRelease(admin, game.Id);
            catalog.CommitRelease(admin, game.Id, release, new UnpackedBuild("index.html", 1, 1, []), null, null);
            return catalog.SetPublic(admin, game.Id, isPublic);
        });

    private static async Task Enter(ServerHarness h, RecordingConnection conn, GameView game)
    {
        await h.Request(conn, new JoinRoomRequest(game.RoomId));
        Assert.Contains(h.Events<JoinRoomResultEvent>(conn), e => e.RoomId == game.RoomId && e.Success);
    }

    [Fact]
    public async Task Input_From_The_Games_Room_Reaches_Its_Module_And_Comes_Back()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var (admin, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId, Slug);
        var (player, _) = await Join(h, "Ann");
        await Enter(h, player, game);

        await h.Request(player, new GameInputRequest { GameId = game.Id, Data = [1, 2, 3] });

        Assert.Equal(1, echo.Opened);
        Assert.Contains($"in {player.Id} 3", echo.Log);
        var data = await h.WaitFor<GameDataEvent>(player);
        Assert.Equal(game.Id, data.GameId);
        Assert.Equal([1, 2, 3], data.Data);
        var frame = await h.WaitFor<GameFrameEvent>(player);
        Assert.Equal([1, 2, 3], frame.Data);
        Assert.Empty(h.Events<GameDataEvent>(admin)); // the admin is not in the room
        Assert.True(echo.Ticks > 0);
    }

    [Fact]
    public async Task Input_Is_Ignored_Outside_The_Room_For_Other_Games_And_When_Too_Large()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId, Slug);
        var other = await Publish(h, adminId, "plain-game");
        var (player, _) = await Join(h, "Ann");

        await h.Request(player, new GameInputRequest { GameId = game.Id, Data = [1] }); // in the lobby
        await Enter(h, player, other);
        await h.Request(player, new GameInputRequest { GameId = other.Id, Data = [1] }); // no module
        await h.Request(player, new GameInputRequest { GameId = game.Id, Data = [1] }); // another room
        await Enter(h, player, game);
        await h.Request(player, new GameInputRequest { GameId = game.Id, Data = new byte[LiveGames.MaxInputBytes + 1] });
        await h.Request(player, new GameInputRequest { GameId = game.Id, Data = [] });

        Assert.Equal(0, echo.Opened);
        Assert.Empty(h.Events<GameDataEvent>(player));
    }

    [Fact]
    public async Task A_Client_Leaving_The_Room_Is_Told_Once_And_A_Game_That_Changed_Its_Slug_Closes_Its_Session()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId, Slug);
        var (player, _) = await Join(h, "Ann");
        await Enter(h, player, game);
        await h.Request(player, new GameInputRequest { GameId = game.Id, Data = [1] });

        await h.Request(player, new JoinRoomRequest("lobby"));
        await h.Settle();
        Assert.Single(echo.Log, l => l == $"left {player.Id}");

        await h.Server.RunOnTickAsync(() =>
        {
            var admin = h.Service<UserDirectory>().FindById(adminId)!;
            h.Service<GameCatalog>().Update(admin, game.Id, new GameFields(Slug: "renamed-game"));
            return true;
        });
        await h.Settle();
        Assert.Equal(1, echo.Disposed);
        Assert.Null(h.Service<LiveGames>().SessionOf(game.Id));
    }

    [Fact]
    public async Task Input_Is_Rate_Limited_Per_Connection()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var (_, adminId) = await Join(h, "Boss", "boss");
        var game = await Publish(h, adminId, Slug);
        var (player, _) = await Join(h, "Ann");
        await Enter(h, player, game);

        for (var i = 0; i < 200; i++)
            h.Server.ProcessClientRequest(player.Id, new GameInputRequest { GameId = game.Id, Data = [1] });
        await h.Settle();

        var count = echo.Log.Count(l => l.StartsWith("in "));
        Assert.InRange(count, (int)LiveGames.InputBurst, (int)LiveGames.InputBurst + 20);
    }
}

using System.Collections.Concurrent;
using System.Text;
using Microsoft.Extensions.DependencyInjection;
using WsServer.Games.Live;

namespace WsServer.Tests;

/// <summary>A live connection that records what the server sent it (data / frames, without the kind byte).</summary>
internal sealed class FakeLiveConnection(uint id, string slug, string player, string name = "Ann") : ILiveConnection
{
    public uint Id { get; } = id;
    public string Slug { get; } = slug;
    public string Player { get; } = player;
    public string Name { get; } = name;
    public readonly ConcurrentQueue<byte[]> Data = new();
    public readonly ConcurrentQueue<byte[]> Frames = new();
    public bool Terminated;

    public void Send(ArraySegment<byte> data)
    {
        Assert.Equal(LiveContext.DataKind, data[0]);
        Data.Enqueue(data[1..].ToArray());
    }

    public void SendLatest(ArraySegment<byte> data)
    {
        Assert.Equal(LiveContext.FrameKind, data[0]);
        Frames.Enqueue(data[1..].ToArray());
    }

    public void Terminate() => Terminated = true;
}

internal static class LiveHarness
{
    private static int _nextId = 1000;

    /// <summary>A connection that finished its handshake (connected on the tick thread).</summary>
    public static async Task<FakeLiveConnection> Connect(this ServerHarness h, string slug, string player, string name = "Ann")
    {
        var conn = new FakeLiveConnection((uint)Interlocked.Increment(ref _nextId), slug, player, name);
        h.Server.Post(() => h.Service<LiveGames>().Connect(conn));
        await h.Settle();
        return conn;
    }

    public static async Task Send(this ServerHarness h, FakeLiveConnection conn, params byte[] data)
    {
        h.Server.Post(() => h.Service<LiveGames>().Input(conn.Id, data));
        await h.Settle();
    }

    public static async Task Drop(this ServerHarness h, FakeLiveConnection conn)
    {
        h.Server.Post(() => h.Service<LiveGames>().Disconnect(conn.Id));
        await h.Settle();
    }
}

/// <summary>
/// The live channel: a game's connection reaches the module of its slug, sessions hear who
/// left and are closed, what they send arrives framed as data / frame; admission limits.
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
            public void Input(uint id, ReadOnlySpan<byte> data)
            {
                game.Log.Enqueue($"in {id} {data.Length} {context.NameOf(id)} {context.PlayerOf(id)}");
                var copy = data.ToArray();
                context.Send(id, copy);
                context.Frame(copy, other => other == id);
            }

            public void Left(uint id) => game.Log.Enqueue($"left {id}");
            public void Tick(float dt) => Interlocked.Increment(ref game.Ticks);
            public void Dispose() => Interlocked.Increment(ref game.Disposed);
        }
    }

    private static (ServerHarness H, EchoGame Game) NewHarness(Action<GameServerOptions>? configure = null)
    {
        var echo = new EchoGame();
        var h = new ServerHarness(configure, services => services.AddSingleton<ILiveGame>(echo));
        return (h, echo);
    }

    [Fact]
    public async Task Input_Reaches_The_Module_Of_Its_Slug_And_Comes_Back_Framed()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var ann = await h.Connect(Slug, "p-ann", "Ann");
        var bob = await h.Connect(Slug, "p-bob", "Bob");
        Assert.Equal(0, echo.Opened); // opened by the first input, not by connecting

        await h.Send(ann, 1, 2, 3);

        Assert.Equal(1, echo.Opened);
        Assert.Contains($"in {ann.Id} 3 Ann p-ann", echo.Log);
        Assert.Equal([1, 2, 3], Assert.Single(ann.Data));
        Assert.Equal([1, 2, 3], Assert.Single(ann.Frames));
        Assert.Empty(bob.Data);
        Assert.True(echo.Ticks > 0);
    }

    [Fact]
    public async Task Input_Is_Ignored_From_Unknown_Connections_Other_Slugs_And_When_Empty_Or_Too_Large()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var stranger = new FakeLiveConnection(7, Slug, "p");
        await h.Send(stranger, 1); // never connected
        var other = await h.Connect("no-such-game", "p");
        await h.Send(other, 1); // no module: not even connected
        var ann = await h.Connect(Slug, "p-ann");
        await h.Send(ann, new byte[LiveGames.MaxInputBytes + 1]);
        await h.Send(ann);

        Assert.Equal(0, echo.Opened);
        Assert.Empty(ann.Data);
    }

    [Fact]
    public async Task A_Connection_That_Sent_Input_Is_Told_Once_When_It_Goes()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var ann = await h.Connect(Slug, "p-ann");
        var quiet = await h.Connect(Slug, "p-quiet");
        await h.Send(ann, 1);

        await h.Drop(ann);
        await h.Drop(ann);
        await h.Drop(quiet);

        Assert.Single(echo.Log, l => l == $"left {ann.Id}");
        Assert.DoesNotContain($"left {quiet.Id}", echo.Log); // never played
        Assert.NotNull(h.Service<LiveGames>().SessionOf(Slug)); // closed only after EmptyTimeout
    }

    [Fact]
    public async Task Input_Is_Rate_Limited_Per_Connection()
    {
        var (h, echo) = NewHarness();
        await using var _ = h;
        var ann = await h.Connect(Slug, "p-ann");
        var live = h.Service<LiveGames>();

        for (var i = 0; i < 200; i++)
            h.Server.Post(() => live.Input(ann.Id, [1]));
        await h.Settle();

        var count = echo.Log.Count(l => l.StartsWith("in "));
        Assert.InRange(count, (int)LiveGames.InputBurst, (int)LiveGames.InputBurst + 20);
    }

    [Fact]
    public async Task Admission_Limits_All_Sockets_And_Those_Of_One_Address_And_Stops_With_The_Server()
    {
        var (h, _) = NewHarness(o =>
        {
            o.LiveMaxConnections = 3;
            o.LiveMaxConnectionsPerIp = 2;
        });
        await using var _h = h;
        var live = h.Service<LiveGames>();

        Assert.Equal(LiveGames.Admission.Ok, live.TryAdmit("1.1.1.1", out var a1));
        Assert.Equal(LiveGames.Admission.Ok, live.TryAdmit("1.1.1.1", out _));
        Assert.Equal(LiveGames.Admission.TooManyFromIp, live.TryAdmit("1.1.1.1", out _));
        Assert.Equal(LiveGames.Admission.Ok, live.TryAdmit("2.2.2.2", out var b1));
        Assert.Equal(LiveGames.Admission.Full, live.TryAdmit("3.3.3.3", out _));
        Assert.NotEqual(a1, b1);

        live.Release(a1, "1.1.1.1");
        live.Release(a1, "1.1.1.1"); // released once
        Assert.Equal(2, live.Connections);
        Assert.Equal(LiveGames.Admission.Ok, live.TryAdmit("1.1.1.1", out var a3));

        var socket = new FakeLiveConnection(a3, Slug, "p");
        Assert.True(live.Attach(socket));
        live.TerminateAll();
        Assert.True(socket.Terminated);
        Assert.Equal(LiveGames.Admission.Stopping, live.TryAdmit("4.4.4.4", out _));
    }

    [Theory]
    [InlineData(16, "Ann", "Ann")]
    [InlineData(16, "", LiveSocket.DefaultName)]
    [InlineData(16, "   ", LiveSocket.DefaultName)]
    [InlineData(16, "Пилот длинного неба", "Пилот длинного н")]
    public void The_Handshake_Gives_A_Hashed_Player_And_A_Clean_Name(int keyBytes, string name, string expected)
    {
        var key = Enumerable.Range(0, keyBytes).Select(i => (byte)i).ToArray();
        var message = new byte[] { LiveSocket.HandshakeKind }.Concat(key).Concat(Encoding.UTF8.GetBytes(name)).ToArray();

        var (player, cleaned) = LiveSocket.ReadHandshake(message)!.Value;

        Assert.Equal(expected, cleaned);
        Assert.Equal(64, player.Length); // SHA-256, hex
        Assert.DoesNotContain(Convert.ToHexStringLower(key), player);
    }

    [Fact]
    public void A_Handshake_With_A_Short_Key_A_Long_Name_Or_Another_Kind_Is_Refused()
    {
        Assert.Null(LiveSocket.ReadHandshake(new byte[1 + LiveSocket.KeyBytes - 1]));
        Assert.Null(LiveSocket.ReadHandshake(new byte[1 + LiveSocket.KeyBytes + LiveSocket.MaxNameBytes + 1]));
        var other = new byte[1 + LiveSocket.KeyBytes];
        other[0] = 5;
        Assert.Null(LiveSocket.ReadHandshake(other));
    }
}

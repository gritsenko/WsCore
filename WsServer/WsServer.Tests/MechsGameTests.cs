using WsServer.Games.Live;
using WsServer.Games.Mechs;

namespace WsServer.Tests;

/// <summary>Voxel Mechs on the real server's live channel: who plays, who watches, bots, input, drops, holds.</summary>
public class MechsGameTests
{
    private static ServerHarness NewHarness(double holdSeconds = 10) => new(o =>
    {
        o.MechsSeed = 5;
        o.MechsHoldSeconds = holdSeconds;
    });

    private static async Task<FakeLiveConnection> Hello(ServerHarness h, string player, byte kind = 1, string name = "Ann")
    {
        var conn = await h.Connect(MechsGame.Slug, player, name);
        await h.Send(conn, MechWire.HelloMessage, kind);
        return conn;
    }

    private static byte[][] Data(FakeLiveConnection conn, byte kind) => conn.Data.Where(d => d[0] == kind).ToArray();

    private static Task<T> OnArena<T>(ServerHarness h, Func<MechsSession, T> read) => h.Server.RunOnTickAsync(() =>
        read((MechsSession)h.Service<LiveGames>().SessionOf(MechsGame.Slug)!));

    [Fact]
    public async Task A_Player_Gets_A_Mech_Bots_Fill_The_Arena_And_Frames_Arrive()
    {
        await using var h = NewHarness();
        var ann = await Hello(h, "p-ann", kind: 2, name: "Ann");

        var welcome = Data(ann, MechWire.WelcomeMessage).Single();
        Assert.NotEqual(0, welcome[1]);
        Assert.Equal(MechWire.WatchNone, welcome[2]);
        var (humans, bots, kind, name) = await OnArena(h, s =>
            (s.Arena.Humans, s.Arena.Bots, s.Arena.Find(welcome[1])!.Kind, s.Arena.Find(welcome[1])!.Name));
        Assert.Equal((1, MechArena.MaxMechs - 1, (byte)2, "Ann"), (humans, bots, kind, name));
        Assert.NotEmpty(Data(ann, MechWire.RosterMessage));
        await TestSupport.WaitUntil(() => ann.Frames.Count > 1);
        var frame = ann.Frames.Last();
        Assert.Equal(MechWire.FrameMessage, frame[0]);
        Assert.Equal(MechArena.MaxMechs, frame[13]); // the mech count after the header

        await Hello(h, "p-bob", name: "Bob");
        Assert.Equal((2, MechArena.MaxMechs - 2), await OnArena(h, s => (s.Arena.Humans, s.Arena.Bots)));
    }

    [Fact]
    public async Task Input_Steps_Walk_The_Mech_And_Are_Acknowledged()
    {
        await using var h = NewHarness();
        var ann = await Hello(h, "p-ann");
        var id = Data(ann, MechWire.WelcomeMessage).Single()[1];
        var (x0, _) = await OnArena(h, s => (s.Arena.Find(id)!.X, s.Arena.Find(id)!.Z));

        // Towards the centre, whichever spawn it got.
        var mx = (sbyte)(x0 > 0 ? -127 : 127);
        for (ushort seq = 1; seq <= 20; seq++)
            await h.Send(ann, MechWire.InputMessage, 1, (byte)seq, (byte)(seq >> 8), (byte)mx, 0, 0, 0, 0);
        await h.Settle();
        var (x1, ack) = await OnArena(h, s => (s.Arena.Find(id)!.X, s.Arena.Find(id)!.Ack));
        Assert.True(MathF.Abs(x1 - x0) > 0.5f, $"{x0} → {x1}");
        Assert.Equal(20, ack);
    }

    [Fact]
    public async Task A_Second_Tab_Of_The_Same_Player_Watches_Then_Takes_The_Same_Mech_Over()
    {
        await using var h = NewHarness();
        var tab1 = await Hello(h, "p-ann");
        var tab2 = await Hello(h, "p-ann");
        var mechId = Data(tab1, MechWire.WelcomeMessage).Single()[1];
        var watch = Data(tab2, MechWire.WelcomeMessage).Single();
        Assert.Equal((0, MechWire.WatchOtherTab), (watch[1], watch[2]));
        await TestSupport.WaitUntil(() => !tab2.Frames.IsEmpty); // watchers see the arena

        await h.Drop(tab1);
        var welcomes = Data(tab2, MechWire.WelcomeMessage);
        Assert.Equal(2, welcomes.Length);
        Assert.Equal(mechId, welcomes[1][1]); // the same mech, score and all
        Assert.Equal((1, 0), await OnArena(h, s => (s.Arena.Humans, s.Held)));
    }

    [Fact]
    public async Task A_Dropped_Player_Gets_The_Mech_Back_Within_The_Hold_With_Input_Numbered_Afresh()
    {
        await using var h = NewHarness();
        var first = await Hello(h, "p-ann");
        var mechId = Data(first, MechWire.WelcomeMessage).Single()[1];
        for (ushort seq = 1; seq <= 5; seq++)
            await h.Send(first, MechWire.InputMessage, 1, (byte)seq, 0, 0, 0, 0, 0, 0);
        await OnArena(h, s => s.Arena.Find(mechId)!.Kills = 3);

        await h.Drop(first);
        Assert.Equal((1, 1), await OnArena(h, s => (s.Arena.Humans, s.Held))); // still there, waiting

        var back = await Hello(h, "p-ann", name: "Ann2");
        Assert.Equal(mechId, Data(back, MechWire.WelcomeMessage).Single()[1]);
        await h.Send(back, MechWire.InputMessage, 1, 1, 0, 0, 0, 0, 0, 0); // a reloaded page starts at 1 again
        await h.Settle();
        var (kills, ack, name, held) = await OnArena(h, s =>
            (s.Arena.Find(mechId)!.Kills, s.Arena.Find(mechId)!.Ack, s.Arena.Find(mechId)!.Name, s.Held));
        Assert.Equal((3, (ushort)1, "Ann2", 0), (kills, ack, name, held));
    }

    [Fact]
    public async Task A_Mech_Not_Claimed_Within_The_Hold_Goes_And_A_Bot_Takes_The_Place()
    {
        await using var h = NewHarness(holdSeconds: 0.1);
        var ann = await Hello(h, "p-ann");
        await Hello(h, "p-bob", name: "Bob");

        await h.Drop(ann);
        await TestSupport.WaitUntil(() => h.Server.RunOnTickAsync(() =>
            ((MechsSession)h.Service<LiveGames>().SessionOf(MechsGame.Slug)!).Held == 0).Result);
        // (its id may be reused by the new bot)
        var (humans, count, held) = await OnArena(h, s =>
            (s.Arena.Humans, s.Arena.Mechs.Count, s.Arena.Mechs.Any(m => m.ClientId == uint.MaxValue)));
        Assert.Equal((1, MechArena.MaxMechs, false), (humans, count, held));
    }

    [Fact]
    public async Task The_Last_Player_Leaving_Takes_The_Bots_Along()
    {
        await using var h = NewHarness(holdSeconds: 0);
        var ann = await Hello(h, "p-ann");
        await h.Drop(ann);
        Assert.Equal(0, await OnArena(h, s => s.Arena.Mechs.Count));
    }
}

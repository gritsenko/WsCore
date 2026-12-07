using Game.ServerLogic.Account.Events;
using Game.ServerLogic.Account.Requests;
using Game.ServerLogic.Player.Requests;
using Game.ServerLogic.Presence.Requests;
using WsServer.Sessions;

namespace WsServer.Tests;

/// <summary>
/// Renames and avatar changes of an identified user cool down, more with every change:
/// free, then 5 min, 10, 20 … up to a day; a wait that ran out and stayed unused for as
/// long again starts the streak over.
/// </summary>
public class ProfileCooldownTests
{
    private const long Min = 60_000;
    private const long Base = 5 * Min, Max = 24 * 60 * Min;

    private const string AnnKey = "ann-key-0123456789abcdef";
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];

    // ---- the cooldown itself --------------------------------------------------------------

    [Fact]
    public void Delays_Double_UpToTheMax()
    {
        var delays = Enumerable.Range(1, 12).Select(n => ChangeCooldown.DelayMs(n, Base, Max) / Min);
        Assert.Equal([5L, 10, 20, 40, 80, 160, 320, 640, 1280, 1440, 1440, 1440], delays);
        Assert.Equal(Max, ChangeCooldown.DelayMs(1000, Base, Max)); // no overflow
        Assert.Equal(0, ChangeCooldown.DelayMs(1, 0, Max));
    }

    [Fact]
    public void FirstChangeIsFree_ThenEachWaitDoubles()
    {
        var c = new ChangeCooldown();
        long now = 1_000_000;
        Assert.True(c.TryUse(now, Base, Max));
        Assert.Equal(Base, c.WaitMs(now));

        Assert.False(c.TryUse(now + Base - 1, Base, Max));
        now += Base;
        Assert.Equal(10 * Min, c.NextDelayMs(now, Base, Max));
        Assert.True(c.TryUse(now, Base, Max));
        Assert.Equal(10 * Min, c.WaitMs(now));

        now += 10 * Min;
        Assert.True(c.TryUse(now, Base, Max));
        Assert.Equal(20 * Min, c.WaitMs(now));
    }

    [Fact]
    public void AWaitUnusedForAsLongAgain_StartsTheStreakOver()
    {
        var c = new ChangeCooldown();
        long now = 0;
        c.TryUse(now, Base, Max); // wait 5
        now += 5 * Min;
        c.TryUse(now, Base, Max); // wait 10: ends at +10, the streak lasts until +20

        Assert.Equal(20 * Min, c.NextDelayMs(now + 20 * Min - 1, Base, Max));
        Assert.Equal(Base, c.NextDelayMs(now + 20 * Min, Base, Max));
        Assert.True(c.TryUse(now + 20 * Min, Base, Max));
        Assert.Equal(Base, c.WaitMs(now + 20 * Min));
    }

    [Fact]
    public void BaseZero_IsNoLimit()
    {
        var c = new ChangeCooldown();
        for (var i = 0; i < 5; i++)
            Assert.True(c.TryUse(0, 0, Max));
        Assert.Equal(0, c.WaitMs(0));
    }

    // ---- through the server ---------------------------------------------------------------

    private static ServerHarness Harness(Func<long> clock)
    {
        var h = new ServerHarness(o =>
        {
            o.ProfileChangeCooldownBaseSeconds = 300;
            o.ProfileChangeCooldownMaxSeconds = 86_400;
        });
        h.Sessions.CooldownClockMs = clock;
        return h;
    }

    private static async Task<RecordingConnection> Join(ServerHarness h, string name)
    {
        var conn = await h.Connect();
        await h.Request(conn, new IdentifyRequest { UserKey = AnnKey, Name = name });
        return conn;
    }

    [Fact]
    public async Task Rename_IsRefusedWhileCoolingDown_AndTheNameStays()
    {
        long now = 10_000_000;
        await using var h = Harness(() => now);
        var ann = await Join(h, "Ann");
        var initial = h.Events<ProfileCooldownEvent>(ann).Single();
        Assert.Equal((300.0, 0.0, 300.0), (initial.BaseSeconds, initial.NameWaitSeconds, initial.NameNextSeconds));

        await h.Request(ann, new SetPlayerNameRequest { Name = "Annie" });
        Assert.Equal("Annie", h.Sessions.Get(ann.Id)!.User!.Name);
        Assert.True(h.Events<AccountResultEvent>(ann).Last() is { Action: AccountAction.Rename, Success: true });
        var after = h.Events<ProfileCooldownEvent>(ann).Last();
        Assert.Equal((300.0, 600.0), (after.NameWaitSeconds, after.NameNextSeconds));

        now += 2 * Min;
        await h.Request(ann, new SetPlayerNameRequest { Name = "Anna" });
        Assert.Equal("Annie", h.Sessions.Get(ann.Id)!.User!.Name);
        Assert.True(h.Events<AccountResultEvent>(ann).Last()
            is { Action: AccountAction.Rename, Success: false, Error: AccountError.Cooldown });
        Assert.Equal(180.0, h.Events<ProfileCooldownEvent>(ann).Last().NameWaitSeconds);

        // The same name is no change: not refused, no wait spent.
        await h.Request(ann, new SetPlayerNameRequest { Name = "Annie" });
        Assert.Equal(180.0, h.Events<ProfileCooldownEvent>(ann).Last().NameWaitSeconds);

        now += 3 * Min;
        await h.Request(ann, new SetPlayerNameRequest { Name = "Anna" });
        Assert.Equal("Anna", h.Sessions.Get(ann.Id)!.User!.Name);
        Assert.Equal(600.0, h.Events<ProfileCooldownEvent>(ann).Last().NameWaitSeconds);
    }

    [Fact]
    public async Task Reconnecting_UnderAnotherName_DoesNotGetRoundIt()
    {
        long now = 10_000_000;
        await using var h = Harness(() => now);
        var ann = await Join(h, "Ann");
        await h.Request(ann, new SetPlayerNameRequest { Name = "Annie" });
        await h.Disconnect(ann);

        var again = await Join(h, "Anna");
        Assert.Equal("Annie", h.Sessions.Get(again.Id)!.Name);
        Assert.Equal(300.0, h.Events<ProfileCooldownEvent>(again).Single().NameWaitSeconds);
    }

    [Fact]
    public async Task Avatar_CoolsDownApartFromTheName_AndRemovingIsFree()
    {
        long now = 10_000_000;
        await using var h = Harness(() => now);
        var ann = await Join(h, "Ann");
        await h.Request(ann, new SetPlayerNameRequest { Name = "Annie" });

        await h.Request(ann, new SetAvatarRequest { Image = Png });
        Assert.True(h.Events<AccountResultEvent>(ann).Last() is { Action: AccountAction.Avatar, Success: true });

        now += 1 * Min;
        await h.Request(ann, new SetAvatarRequest { Image = Png });
        Assert.True(h.Events<AccountResultEvent>(ann).Last()
            is { Action: AccountAction.Avatar, Success: false, Error: AccountError.Cooldown });
        var state = h.Events<ProfileCooldownEvent>(ann).Last();
        Assert.Equal((240.0, 240.0), (state.AvatarWaitSeconds, state.NameWaitSeconds));

        await h.Request(ann, new SetAvatarRequest { Image = [] });
        Assert.True(h.Events<AccountResultEvent>(ann).Last() is { Action: AccountAction.Avatar, Success: true });
        Assert.Equal(0u, h.Sessions.Get(ann.Id)!.User!.AvatarVersion);
    }

    [Fact]
    public async Task AnonymousConnections_AreNotLimited()
    {
        await using var h = Harness(() => 0);
        var guest = await h.Connect();
        await h.Request(guest, new SetPlayerNameRequest { Name = "One" });
        await h.Request(guest, new SetPlayerNameRequest { Name = "Two" });
        Assert.Equal("Two", h.Sessions.Get(guest.Id)!.Name);
        Assert.Empty(h.Events<AccountResultEvent>(guest));
    }
}

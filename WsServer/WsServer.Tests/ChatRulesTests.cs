using Game.ServerLogic.Account.Events;
using Game.ServerLogic.Account.Requests;
using Game.ServerLogic.Chat.Events;
using Game.ServerLogic.Chat.Requests;
using Game.ServerLogic.Moderation.Events;
using Game.ServerLogic.Moderation.Requests;
using Game.ServerLogic.Player.Requests;
using Game.ServerLogic.Presence.Events;
using Game.ServerLogic.Presence.Requests;
using Game.ServerLogic.Rooms.Requests;
using WsServer.Abstract.Messages;
using WsServer.Moderation;

namespace WsServer.Tests;

/// <summary>
/// A channel's chat rules: slow mode (one message per N seconds per member, admins exempt)
/// and the obscenity filter (a message with an obscene word is refused, admins included);
/// both on in the lobby until changed. Names, "about" texts and logins are always filtered.
/// </summary>
public class ChatRulesTests
{
    private const string Password = "correct horse";
    private const string Lobby = "lobby";

    private static ServerHarness NewHarness(string? db = null) => new(o =>
    {
        o.AdminLogins = ["boss"];
        o.ModerationRequestCooldownSeconds = 0;
        o.HomeRoomSlowModeSeconds = 10;
        if (db != null)
            o.ChatDatabasePath = db;
    });

    private static async Task<(RecordingConnection Conn, uint UserId)> Join(ServerHarness h, string name, string? login = null, string? key = null)
    {
        var conn = await h.Connect();
        await h.Request(conn, new IdentifyRequest { UserKey = key ?? $"{name.ToLowerInvariant()}-key-0123456789abcdef", Name = name });
        var userId = h.Events<PresenceSnapshotEvent>(conn).Single().YourUserId;
        if (login != null)
        {
            await h.Request(conn, new ClaimAccountRequest { Login = login, Password = Password });
            await TestSupport.WaitUntil(() => h.Events<AccountResultEvent>(conn).Any(e => e.Action == AccountAction.Claim));
        }
        return (conn, userId);
    }

    private static async Task<ModerationResultEvent> Do(ServerHarness h, RecordingConnection conn, IClientRequest request)
    {
        var before = h.Events<ModerationResultEvent>(conn).Length;
        await h.Request(conn, request);
        await TestSupport.WaitUntil(() => h.Events<ModerationResultEvent>(conn).Length > before);
        return h.Events<ModerationResultEvent>(conn).Last();
    }

    // The message as the room heard it, or null with the refusal the sender got.
    private static async Task<(ChatMessageEvent? Sent, ModerationResultEvent? Refused)> Say(
        ServerHarness h, RecordingConnection conn, string text)
    {
        var sent = h.Events<ChatMessageEvent>(conn).Length;
        var refused = h.Events<ModerationResultEvent>(conn).Length;
        await h.Request(conn, new ChatMessageRequest { Message = text });
        return (h.Events<ChatMessageEvent>(conn).Skip(sent).LastOrDefault(),
            h.Events<ModerationResultEvent>(conn).Skip(refused).LastOrDefault());
    }

    private static ChannelPermissionsInfo Channel(ServerHarness h, RecordingConnection conn, string roomId)
        => h.Events<ChannelPermissionsEvent>(conn).SelectMany(e => e.Channels).Last(c => c.RoomId == roomId);

    [Fact]
    public async Task TheLobby_HasSlowModeAndTheFilter_OtherChannelsNeither()
    {
        await using var h = NewHarness();
        var (boss, _) = await Join(h, "Boss", "boss");
        var created = await Do(h, boss, new CreateChannelRequest { Name = "Флуд" });

        Assert.Equal((10, true), (Channel(h, boss, Lobby).SlowModeSeconds, Channel(h, boss, Lobby).ProfanityFilter));
        var flood = Channel(h, boss, created.RoomId!);
        Assert.Equal((0, false), (flood.SlowModeSeconds, flood.ProfanityFilter));
    }

    [Fact]
    public async Task SlowMode_HoldsAMember_AcrossTabs_UntilTheIntervalPassed()
    {
        await using var h = NewHarness();
        var clock = h.Service<ChannelPermissions>();
        long now = 1_000_000;
        clock.NowMs = () => now;
        var (ann, _) = await Join(h, "Ann");
        var (bob, _) = await Join(h, "Bob");

        Assert.NotNull((await Say(h, ann, "привет")).Sent);
        now += 4_000;
        var (sent, refused) = await Say(h, ann, "ещё");
        Assert.Null(sent);
        Assert.Equal((ModerationAction.SendMessage, ModerationError.SlowMode, 6.0, Lobby),
            (refused!.Action, refused.Error, refused.WaitSeconds, refused.RoomId));
        // The same user in another tab is the same writer.
        var (annTab, _) = await Join(h, "Ann", key: "ann-key-0123456789abcdef");
        Assert.Equal(ModerationError.SlowMode, (await Say(h, annTab, "а так?")).Refused?.Error);
        // Somebody else is not held up.
        Assert.NotNull((await Say(h, bob, "я тоже")).Sent);

        now += 6_000;
        Assert.NotNull((await Say(h, ann, "теперь можно")).Sent);
    }

    [Fact]
    public async Task SlowMode_DoesNotHoldAdmins()
    {
        await using var h = NewHarness();
        var (boss, _) = await Join(h, "Boss", "boss");
        Assert.NotNull((await Say(h, boss, "раз")).Sent);
        Assert.NotNull((await Say(h, boss, "два")).Sent);
    }

    [Fact]
    public async Task TheFilter_RefusesObsceneMessages_AdminsIncluded_AndOnlyWhereItIsOn()
    {
        await using var h = NewHarness();
        var (ann, _) = await Join(h, "Ann");
        var (boss, _) = await Join(h, "Boss", "boss");

        var (sent, refused) = await Say(h, ann, "ну и пиздец");
        Assert.Null(sent);
        Assert.Equal(ModerationError.Profanity, refused?.Error);
        Assert.DoesNotContain(h.Events<ChatMessageEvent>(boss), m => m.Message.Contains("пиздец"));
        Assert.Equal(ModerationError.Profanity, (await Say(h, boss, "бля")).Refused?.Error);
        // A refused message starts no slow-mode wait.
        Assert.NotNull((await Say(h, ann, "ну и дела")).Sent);

        var created = await Do(h, boss, new CreateChannelRequest { Name = "Курилка" });
        await h.Request(boss, new JoinRoomRequest { RoomId = created.RoomId! });
        Assert.NotNull((await Say(h, boss, "бля")).Sent);
    }

    [Fact]
    public async Task ChatRules_AreChangedWithRestrictMembers_ToTheListedIntervals_AndKeptAcrossARestart()
    {
        using var db = new TempDatabase();
        await using (var h = NewHarness(db.Path))
        {
            var (ann, _) = await Join(h, "Ann");
            var (boss, _) = await Join(h, "Boss", "boss");

            Assert.Equal(ModerationError.Forbidden, (await Do(h, ann, new SetChannelChatRulesRequest
                { RoomId = Lobby, SlowModeSeconds = 0, ProfanityFilter = false })).Error);
            Assert.Equal(ModerationError.BadValue, (await Do(h, boss, new SetChannelChatRulesRequest
                { RoomId = Lobby, SlowModeSeconds = 7, ProfanityFilter = true })).Error);
            Assert.Equal(ModerationError.NoChannel, (await Do(h, boss, new SetChannelChatRulesRequest
                { RoomId = "nope", SlowModeSeconds = 0, ProfanityFilter = true })).Error);

            var done = await Do(h, boss, new SetChannelChatRulesRequest { RoomId = Lobby, SlowModeSeconds = 30, ProfanityFilter = false });
            Assert.True(done is { Success: true, Action: ModerationAction.SetChatRules });
            var seen = Channel(h, ann, Lobby);
            Assert.Equal((30, false), (seen.SlowModeSeconds, seen.ProfanityFilter));
            Assert.NotNull((await Say(h, ann, "бля")).Sent);
        }
        await using (var again = NewHarness(db.Path))
        {
            var (ann, _) = await Join(again, "Ann");
            var seen = Channel(again, ann, Lobby);
            Assert.Equal((30, false), (seen.SlowModeSeconds, seen.ProfanityFilter));
        }
    }

    [Fact]
    public async Task ObsceneNames_AboutTexts_AndLogins_AreNeverTaken()
    {
        await using var h = NewHarness();
        var (ann, _) = await Join(h, "Ann");

        await h.Request(ann, new SetPlayerNameRequest { Name = "Хуйло" });
        Assert.Equal("Ann", h.Sessions.Get(ann.Id)!.Name);
        Assert.True(h.Events<AccountResultEvent>(ann).Last()
            is { Action: AccountAction.Rename, Success: false, Error: AccountError.Profanity });

        await h.Request(ann, new UpdateProfileRequest { About = "я сука" });
        await TestSupport.WaitUntil(() => h.Events<AccountResultEvent>(ann).Last().Action == AccountAction.Profile);
        Assert.Equal(AccountError.Profanity, h.Events<AccountResultEvent>(ann).Last().Error);
        Assert.Equal(string.Empty, h.Sessions.Get(ann.Id)!.User!.About);

        await h.Request(ann, new ClaimAccountRequest { Login = "blyat", Password = Password });
        await TestSupport.WaitUntil(() => h.Events<AccountResultEvent>(ann).Last().Action == AccountAction.Claim);
        Assert.Equal(AccountError.Profanity, h.Events<AccountResultEvent>(ann).Last().Error);
    }

    [Fact]
    public async Task EnteringUnderAnObsceneName_KeepsTheDefaultName_AndSaysWhy()
    {
        await using var h = NewHarness();
        var conn = await h.Connect();
        var defaultName = h.Sessions.Get(conn.Id)!.Name;
        await h.Request(conn, new IdentifyRequest { UserKey = "pottymouth-0123456789abcdef", Name = "пиздюк" });

        Assert.Equal(defaultName, h.Sessions.Get(conn.Id)!.User!.Name);
        Assert.True(h.Events<AccountResultEvent>(conn).Single()
            is { Action: AccountAction.Rename, Success: false, Error: AccountError.Profanity });
    }

    [Fact]
    public async Task AnonymousConnections_CannotTakeAnObsceneName_Either()
    {
        await using var h = NewHarness();
        var guest = await h.Connect();
        var before = h.Sessions.Get(guest.Id)!.Name;
        await h.Request(guest, new SetPlayerNameRequest { Name = "fuck" });
        Assert.Equal(before, h.Sessions.Get(guest.Id)!.Name);
    }
}

using System.Net;
using System.Net.WebSockets;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using WsServer.Games;
using WsServer.Games.Live;
using WsServer.Games.Mechs;

namespace WsServer.Tests.Integration;

/// <summary>
/// The live socket over real Kestrel + ClientWebSocket, as a game on another site would use
/// it: no portal connection, handshake → hello → welcome + frames; refusals and limits.
/// </summary>
public sealed class LiveSocketTests : IAsyncLifetime
{
    private WebApplication _app = null!;
    private Uri _base = null!;

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.Services.AddGameServer(configure: o =>
        {
            o.MechsSeed = 5;
            o.LiveHandshakeTimeoutSeconds = 0.5;
            o.LiveMaxConnectionsPerIp = 3;
        });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        _app = builder.Build();
        _app.UseGameServer();
        await _app.StartAsync();
        var address = _app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        _base = new Uri(address.Replace("http://", "ws://"));
    }

    public async Task DisposeAsync()
    {
        await _app.StopAsync();
        await _app.DisposeAsync();
    }

    private async Task<ClientWebSocket> Open(string slug = MechsGame.Slug)
    {
        var socket = new ClientWebSocket();
        await socket.ConnectAsync(new Uri(_base, $"/live/{slug}"), CancellationToken.None);
        return socket;
    }

    private static Task Send(ClientWebSocket socket, byte[] data)
        => socket.SendAsync(data, WebSocketMessageType.Binary, true, CancellationToken.None);

    private static byte[] Handshake(byte keySeed, string name)
        => new byte[] { LiveSocket.HandshakeKind }
            .Concat(Enumerable.Range(0, LiveSocket.KeyBytes).Select(i => (byte)(i + keySeed)))
            .Concat(Encoding.UTF8.GetBytes(name)).ToArray();

    /// <summary>The next message, or null when the server closed the socket.</summary>
    private static async Task<byte[]?> Receive(ClientWebSocket socket, int timeoutMs = 5000)
    {
        using var cts = new CancellationTokenSource(timeoutMs);
        var buffer = new byte[64 * 1024];
        var length = 0;
        while (true)
        {
            ValueWebSocketReceiveResult result;
            try { result = await socket.ReceiveAsync(buffer.AsMemory(length), cts.Token); }
            catch (WebSocketException) { return null; } // closed without a close frame (aborted)
            if (result.MessageType == WebSocketMessageType.Close)
                return null;
            length += result.Count;
            if (result.EndOfMessage)
                return buffer[..length];
        }
    }

    [Fact]
    public async Task A_Game_Connects_Says_Hello_And_Gets_Its_Mech_And_Frames()
    {
        using var socket = await Open();
        await Send(socket, Handshake(1, "Ann"));
        await Send(socket, [MechWire.HelloMessage, 0]);

        var seen = new List<byte[]>();
        while (!(seen.Any(m => m[0] == LiveContext.DataKind && m[1] == MechWire.WelcomeMessage) &&
                 seen.Any(m => m[0] == LiveContext.FrameKind && m[1] == MechWire.FrameMessage)))
            seen.Add(await Receive(socket) ?? throw new Exception("closed"));

        var welcome = seen.First(m => m[0] == LiveContext.DataKind && m[1] == MechWire.WelcomeMessage);
        Assert.NotEqual(0, welcome[2]); // a mech id
        Assert.Equal(MechWire.WatchNone, welcome[3]);
    }

    [Fact]
    public async Task Voxel_City_Gives_A_Car_And_Its_City_In_Frames()
    {
        using var socket = await Open(CityGame.Slug);
        await Send(socket, Handshake(7, "Таксист"));
        await Send(socket, [CityWire.HelloMessage]);

        var seen = new List<byte[]>();
        while (!(seen.Any(m => m[0] == LiveContext.DataKind && m[1] == CityWire.WelcomeMessage) &&
                 seen.Any(m => m[0] == LiveContext.DataKind && m[1] == CityWire.ProfileMessage) &&
                 seen.Any(m => m[0] == LiveContext.FrameKind && m[1] == CityWire.FrameMessage && m[10] == 1)))
            seen.Add(await Receive(socket) ?? throw new Exception("closed"));

        var welcome = seen.First(m => m[0] == LiveContext.DataKind && m[1] == CityWire.WelcomeMessage);
        Assert.NotEqual(0u, BitConverter.ToUInt32(welcome, 2)); // the own car
        Assert.Equal(CityWire.WatchNone, welcome[6]);
        var frame = seen.Last(m => m[0] == LiveContext.FrameKind);
        Assert.Equal(welcome[2..6], frame[11..15]); // the one car is ours
        Assert.Contains("Таксист", Encoding.UTF8.GetString(frame));
    }

    [Fact]
    public async Task An_Unknown_Game_Is_Not_Found_And_A_Plain_Request_Is_Bad()
    {
        var unknown = new ClientWebSocket();
        var e = await Assert.ThrowsAsync<WebSocketException>(() =>
            unknown.ConnectAsync(new Uri(_base, "/live/no-such-game"), CancellationToken.None));
        Assert.Contains("404", e.Message);

        using var http = new HttpClient();
        var plain = await http.GetAsync(new Uri(_base.ToString().Replace("ws://", "http://") + $"live/{MechsGame.Slug}"));
        Assert.Equal(HttpStatusCode.BadRequest, plain.StatusCode);
    }

    [Fact]
    public async Task A_Socket_Without_A_Handshake_Or_With_A_Bad_One_Or_Too_Much_Data_Is_Closed()
    {
        using var silent = await Open();
        Assert.Null(await Receive(silent)); // closed after LiveHandshakeTimeoutSeconds

        using var bad = await Open();
        await Send(bad, [9, 9, 9]);
        Assert.Null(await Receive(bad));

        using var flood = await Open();
        await Send(flood, Handshake(2, "Bob"));
        await Send(flood, new byte[LiveGames.MaxInputBytes + 1]);
        byte[]? message;
        do message = await Receive(flood);
        while (message != null);
    }

    [Fact]
    public async Task One_Address_Gets_At_Most_LiveMaxConnectionsPerIp_Sockets()
    {
        var open = new List<ClientWebSocket>();
        for (var i = 0; i < 3; i++)
            open.Add(await Open());
        var e = await Assert.ThrowsAsync<WebSocketException>(() => Open());
        Assert.Contains("429", e.Message);

        foreach (var socket in open)
        {
            await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, null, CancellationToken.None);
            socket.Dispose();
        }
        await TestSupport.WaitUntil(() => _app.Services.GetRequiredService<LiveGames>().Connections == 0);
        using var again = await Open();
        Assert.Equal(WebSocketState.Open, again.State);
    }
}

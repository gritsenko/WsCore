using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;

namespace WsServer.Games.Live;

/// <summary>
/// A game's own socket at <c>/live/{slug}</c>. Not a portal connection: no session, lobby,
/// presence or chat — just the game's bytes, both ways.
/// <list type="bullet">
/// <item>Handshake, the first message, within <see cref="GameServerOptions.LiveHandshakeTimeoutSeconds"/>:
/// <c>[0][key: 16 bytes][name: UTF-8, ≤ 48 bytes]</c>. The key is random, kept by the game on
/// its device; only its hash is kept here (<see cref="ILiveConnection.Player"/>). It never goes in
/// the URL (proxy logs).</item>
/// <item>Up: the game's bytes as they are (≤ <see cref="LiveGames.MaxInputBytes"/>; larger closes the socket).</item>
/// <item>Down: <c>[1][bytes]</c> = data (reliable, in order), <c>[2][bytes]</c> = frame (latest wins).</item>
/// </list>
/// The Origin is not checked: the socket carries no portal identity, any page may host the game.
/// </summary>
public sealed class LiveSocket : ILiveConnection
{
    public const byte HandshakeKind = 0;
    public const int KeyBytes = 16, MaxNameBytes = 48, MaxNameLength = 16;
    public const string DefaultName = "Пилот";

    private readonly WebSocket _socket;
    private readonly SocketSender _sender;
    private readonly CancellationTokenSource _cts = new();

    public uint Id { get; }
    public string Slug { get; }
    public string Player { get; private set; } = string.Empty;
    public string Name { get; private set; } = DefaultName;

    private LiveSocket(uint id, string slug, WebSocket socket, int sendQueueCapacity, ILogger logger)
    {
        Id = id;
        Slug = slug;
        _socket = socket;
        _sender = new SocketSender(socket, sendQueueCapacity, capacity =>
        {
            logger.LogWarning("Dropping live connection {Id} ({Slug}): send queue full ({Capacity})", Id, Slug, capacity);
            Terminate();
        });
    }

    public void Send(ArraySegment<byte> data) => _sender.Send(data);
    public void SendLatest(ArraySegment<byte> data) => _sender.SendLatest(data);

    public void Terminate()
    {
        _sender.Complete();
        try { _cts.Cancel(); } catch (ObjectDisposedException) { }
    }

    /// <summary>The handshake's player hash and name, or null if it is not one.</summary>
    public static (string Player, string Name)? ReadHandshake(ReadOnlySpan<byte> message)
    {
        if (message.Length < 1 + KeyBytes || message.Length > 1 + KeyBytes + MaxNameBytes || message[0] != HandshakeKind)
            return null;
        var player = Convert.ToHexStringLower(SHA256.HashData(message.Slice(1, KeyBytes)));
        var name = InputSanitizer.Clean(Encoding.UTF8.GetString(message[(1 + KeyBytes)..]), MaxNameLength);
        return (player, string.IsNullOrWhiteSpace(name) ? DefaultName : name);
    }

    public static async Task Handle(HttpContext context, string slug)
    {
        var services = context.RequestServices;
        var live = services.GetRequiredService<LiveGames>();
        if (!live.Knows(slug))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        var options = services.GetRequiredService<GameServerOptions>();
        var logger = services.GetRequiredService<ILogger<LiveSocket>>();
        var ip = context.Connection.RemoteIpAddress?.ToString() ?? string.Empty;
        switch (live.TryAdmit(ip, out var id))
        {
            case LiveGames.Admission.Ok:
                break;
            case LiveGames.Admission.TooManyFromIp:
                context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
                return;
            default:
                context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
                return;
        }

        try
        {
            var socket = await context.WebSockets.AcceptWebSocketAsync();
            var connection = new LiveSocket(id, slug, socket, options.WebSocketSendQueueCapacity, logger);
            if (!live.Attach(connection))
            {
                socket.Abort();
                return;
            }
            await connection.RunAsync(services.GetRequiredService<GameServer>(), live, options, logger);
        }
        finally
        {
            live.Release(id, ip);
        }
    }

    private async Task RunAsync(GameServer server, LiveGames live, GameServerOptions options, ILogger logger)
    {
        var sendLoop = _sender.RunAsync(_cts.Token);
        var connected = false;
        try
        {
            var buffer = new byte[LiveGames.MaxInputBytes];

            using (var handshakeTimeout = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token))
            {
                handshakeTimeout.CancelAfter(TimeSpan.FromSeconds(options.LiveHandshakeTimeoutSeconds));
                var length = await ReceiveAsync(buffer, handshakeTimeout.Token);
                if (length < 0 || ReadHandshake(buffer.AsSpan(0, length)) is not { } hello)
                    return;
                (Player, Name) = hello;
            }
            connected = true;
            server.Post(() => live.Connect(this));

            while (_socket.State == WebSocketState.Open && !_cts.IsCancellationRequested)
            {
                var length = await ReceiveAsync(buffer, _cts.Token);
                if (length < 0)
                    return;
                var data = buffer.AsSpan(0, length).ToArray();
                server.Post(() => live.Input(Id, data));
            }
        }
        catch (OperationCanceledException)
        {
            // A handshake that never came, or the server shutting down.
        }
        catch (WebSocketException)
        {
            // The game went away (tab closed, network lost) — a normal end.
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "Live connection {Id} ({Slug}) failed", Id, Slug);
        }
        finally
        {
            _sender.Complete();
            if (connected)
                server.Post(() => live.Disconnect(Id));
            try { _cts.Cancel(); } catch (ObjectDisposedException) { }
            try { await sendLoop; } catch { /* nothing left to send to */ }
            if (_socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
                try { await _socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, null, CancellationToken.None); }
                catch { /* already gone */ }
            _cts.Dispose();
        }
    }

    /// <summary>One whole binary message into <paramref name="buffer"/>; -1 = the socket is done or broke the rules.</summary>
    private async Task<int> ReceiveAsync(byte[] buffer, CancellationToken ct)
    {
        var length = 0;
        while (true)
        {
            if (length == buffer.Length)
                return -1; // more than MaxInputBytes
            var result = await _socket.ReceiveAsync(buffer.AsMemory(length), ct);
            if (result.MessageType != WebSocketMessageType.Binary)
                return -1; // close, or text
            length += result.Count;
            if (result.EndOfMessage)
                return length;
        }
    }
}

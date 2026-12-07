namespace WsServer.Games.Live;

/// <summary>What a <see cref="ILiveSession"/> may know and do: its game, who is connected, sending.</summary>
public sealed class LiveContext(string slug, IReadOnlyDictionary<uint, ILiveConnection> connections, float tickSeconds)
{
    /// <summary>Down-frame kinds: the first byte of every message the server sends on a live socket.</summary>
    public const byte DataKind = 1, FrameKind = 2;

    public string Slug { get; } = slug;
    /// <summary>The length of one server tick, seconds.</summary>
    public float TickSeconds { get; } = tickSeconds;

    public bool Connected(uint connectionId) => connections.ContainsKey(connectionId);
    /// <summary>The name the player typed (empty once the connection is gone).</summary>
    public string NameOf(uint connectionId) => connections.GetValueOrDefault(connectionId)?.Name ?? string.Empty;
    /// <summary>The player behind a connection (empty once it is gone): the same on every device tab of one key.</summary>
    public string PlayerOf(uint connectionId) => connections.GetValueOrDefault(connectionId)?.Player ?? string.Empty;
    public IEnumerable<uint> ConnectionIds => connections.Keys;

    /// <summary>Reliable, ordered.</summary>
    public void Send(uint connectionId, byte[] data)
    {
        if (connections.TryGetValue(connectionId, out var connection))
            connection.Send(Framed(DataKind, data));
    }

    /// <summary>Reliable, to every connection the filter accepts (framed once).</summary>
    public void SendWhere(byte[] data, Func<uint, bool> recipient)
    {
        ArraySegment<byte>? framed = null;
        foreach (var (id, connection) in connections)
            if (recipient(id))
                connection.Send(framed ??= Framed(DataKind, data));
    }

    /// <summary>Latest-wins (may be replaced by the next frame before it goes), framed once.</summary>
    public void Frame(byte[] data, Func<uint, bool> recipient)
    {
        ArraySegment<byte>? framed = null;
        foreach (var (id, connection) in connections)
            if (recipient(id))
                connection.SendLatest(framed ??= Framed(FrameKind, data));
    }

    private static ArraySegment<byte> Framed(byte kind, byte[] data)
    {
        var bytes = new byte[data.Length + 1];
        bytes[0] = kind;
        data.CopyTo(bytes, 1);
        return bytes;
    }
}

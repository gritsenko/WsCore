namespace WsServer.Games.Live;

/// <summary>
/// The server half of a game that runs a simulation (registered in DI as
/// <see cref="ILiveGame"/>, reached at <c>/live/{Slug}</c>). <see cref="LiveGames"/> opens one
/// <see cref="ILiveSession"/> per slug on its first input and closes it when nobody has been
/// connected for a while. Tick thread only.
/// </summary>
public interface ILiveGame
{
    string Slug { get; }
    ILiveSession Open(LiveContext context);
}

public interface ILiveSession : IDisposable
{
    /// <summary>Bytes from a connection of this game (size and rate already checked).</summary>
    void Input(uint connectionId, ReadOnlySpan<byte> data);

    /// <summary>A connection that sent input is gone.</summary>
    void Left(uint connectionId);

    /// <summary>Every server tick while the session is open.</summary>
    void Tick(float dt);
}

/// <summary>
/// One game's socket as <see cref="LiveGames"/> sees it (a <see cref="LiveSocket"/>, or a
/// recording fake in tests). Send / SendLatest / Terminate are thread-safe.
/// </summary>
public interface ILiveConnection
{
    uint Id { get; }
    string Slug { get; }
    /// <summary>The player behind it: a hash of the key the game keeps on its device (stable across reconnects).</summary>
    string Player { get; }
    /// <summary>The name the player typed in the game (cleaned, never empty).</summary>
    string Name { get; }
    /// <summary>Reliable, in order.</summary>
    void Send(ArraySegment<byte> data);
    /// <summary>Latest wins: replaced by the next one if not sent yet.</summary>
    void SendLatest(ArraySegment<byte> data);
    void Terminate();
}

namespace WsServer.Games.Live;

/// <summary>
/// The server half of a portal game that runs a simulation (registered in DI as
/// <see cref="ILiveGame"/>, picked by the game's slug). <see cref="LiveGames"/> opens one
/// <see cref="ILiveSession"/> per game on its first input and closes it when the game is gone
/// or its room has stayed empty. Tick thread only.
/// </summary>
public interface ILiveGame
{
    string Slug { get; }
    ILiveSession Open(LiveContext context);
}

public interface ILiveSession : IDisposable
{
    /// <summary>Bytes from a page in the game's room (size and rate already checked).</summary>
    void Input(uint clientId, ReadOnlySpan<byte> data);

    /// <summary>A client that sent input is no longer in the game's room (left, disconnected).</summary>
    void Left(uint clientId);

    /// <summary>Every server tick while the session is open.</summary>
    void Tick(float dt);
}

using Game.ServerLogic.Games.Events;
using WsServer.Abstract;
using WsServer.Rooms;
using WsServer.Sessions;

namespace WsServer.Games.Live;

/// <summary>What a <see cref="ILiveSession"/> may know and do: its game, who is there, sending.</summary>
public sealed class LiveContext(string gameId, IGameMessenger messenger, GameCatalog catalog, RoomManager rooms,
    SessionManager sessions, float tickSeconds)
{
    public string GameId { get; } = gameId;
    public string RoomId => GameCatalog.RoomIdOf(GameId);
    /// <summary>The length of one server tick, seconds.</summary>
    public float TickSeconds { get; } = tickSeconds;
    /// <summary>The game as the catalog has it now (null once deleted).</summary>
    public GameView? Game => catalog.Find(GameId);
    public bool InRoom(uint clientId) => rooms.GetRoom(RoomId)?.Clients.ContainsKey(clientId) == true;
    /// <summary>The name the room shows for this connection (empty for an unnamed visitor).</summary>
    public string NameOf(uint clientId) => rooms.GetRoom(RoomId)?.GetClient(clientId)?.Name ?? string.Empty;
    /// <summary>The connection's user (null = anonymous). May change while playing (a login).</summary>
    public UserAccount? UserOf(uint clientId) => sessions.Get(clientId)?.User;

    /// <summary>Reliable, ordered.</summary>
    public void Send(uint clientId, byte[] data)
        => messenger.Send(clientId, new GameDataEvent { GameId = GameId, Data = data });

    /// <summary>Reliable, to every room member the filter accepts (serialized once).</summary>
    public void SendWhere(byte[] data, Func<uint, bool> recipient)
        => messenger.BroadcastWhere(new GameDataEvent { GameId = GameId, Data = data },
            id => recipient(id) && InRoom(id));

    /// <summary>Latest-wins (may be replaced by the next frame before it goes), serialized once.</summary>
    public void Frame(byte[] data, Func<uint, bool> recipient)
        => messenger.BroadcastRoomSnapshot(RoomId, new GameFrameEvent { GameId = GameId, Data = data }, recipient);
}

using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Requests;

/// <summary>
/// Bytes from a portal game to its server module (<see cref="WsServer.Games.Live.ILiveGame"/>),
/// relayed by the page as they are. Only for a published game whose room the sender is in;
/// at most <see cref="WsServer.Games.Live.LiveGames.MaxInputBytes"/> bytes.
/// </summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class GameInputRequest : IClientRequest
{
    public static byte TypeId => 8;
    public string GameId = string.Empty;
    public byte[] Data = [];
}

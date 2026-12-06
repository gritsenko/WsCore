using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

/// <summary>
/// A portal game's state from its server module, in the game's own format. Sent through the
/// latest-wins slot: a newer frame replaces one not yet sent, so it may be lost.
/// </summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class GameFrameEvent : IServerEvent
{
    public static byte TypeId => 9;
    public string GameId = string.Empty;
    public byte[] Data = [];
}

using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

/// <summary>A portal game's event from its server module, in the game's own format. Reliable and ordered.</summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class GameDataEvent : IServerEvent
{
    public static byte TypeId => 10;
    public string GameId = string.Empty;
    public byte[] Data = [];
}

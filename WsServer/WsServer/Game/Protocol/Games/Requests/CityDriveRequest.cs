using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Requests;

[GenerateTypeScript]
[MemoryPackable]
public partial class CityDriveRequest : IClientRequest
{
    public static byte TypeId => 160;
    public string GameId = string.Empty;
    public byte Keys;
}

using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Requests;

/// <summary>A Voxel City action that is not driving: the garage and the current order.</summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class CityActionRequest : IClientRequest
{
    public const byte Buy = 1;
    public const byte Select = 2;
    public const byte Repair = 3;
    public const byte CancelOrder = 4;

    public static byte TypeId => 161;
    public string GameId = string.Empty;
    /// <summary>1 buy (Arg = car), 2 select (Arg = car), 3 repair the selected car, 4 cancel the order.</summary>
    public byte Action;
    public byte Arg;
}

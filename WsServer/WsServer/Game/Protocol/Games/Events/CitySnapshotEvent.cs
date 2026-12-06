using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

[GenerateTypeScript]
[MemoryPackable]
public partial class CitySnapshotEvent : IServerEvent
{
    public static byte TypeId => 160;
    public string GameId = string.Empty;
    [MemoryPackAllowSerialize]
    public List<CityCarState> Cars = new();
}

[GenerateTypeScript]
[MemoryPackable]
public partial class CityCarState
{
    public uint ClientId;
    public string Name = string.Empty;
    public float X;
    public float Z;
    public float Heading;
    public float Speed;
    /// <summary>The car's paint, one of 16, given at spawn and unique among the cars in the city.</summary>
    public byte Color;
}

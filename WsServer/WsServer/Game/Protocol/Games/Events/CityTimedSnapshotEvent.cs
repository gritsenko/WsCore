using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

[GenerateTypeScript]
[MemoryPackable]
public partial class CityTimedSnapshotEvent : IServerEvent
{
    public static byte TypeId => 161;
    public string GameId = string.Empty;
    public double ServerTimeMs;
    [MemoryPackAllowSerialize]
    public List<CityCarState> Cars = new();
}

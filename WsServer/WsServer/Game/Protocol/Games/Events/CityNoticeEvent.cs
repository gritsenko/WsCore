using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

/// <summary>A one-off Voxel City message to one driver (what happened and how much).</summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class CityNoticeEvent : IServerEvent
{
    public const byte OrderTaken = 1;
    public const byte Delivered = 2;
    public const byte DeliveredLate = 3;
    public const byte Crash = 4;
    public const byte PedestrianFine = 5;
    public const byte Bought = 6;
    public const byte Selected = 7;
    public const byte Repaired = 8;
    public const byte NotEnoughMoney = 9;
    public const byte OrderCancelled = 10;
    public const byte Wrecked = 11;
    public const byte NotInGarage = 12;
    public const byte OrderSnatched = 13;
    public const byte FreeRepair = 14;
    /// <summary>Set in <see cref="Arg"/> of <see cref="Delivered"/> when the fare included the tip.</summary>
    public const byte TipFlag = 0x80;

    public static byte TypeId => 164;
    public string GameId = string.Empty;
    /// <summary>One of the constants above.</summary>
    public byte Kind;
    /// <summary>Money (fare, fine, price) or damage percent, by kind.</summary>
    public int Amount;
    /// <summary>A car id or a cargo kind, by kind; Delivered adds <see cref="TipFlag"/>.</summary>
    public byte Arg;
}

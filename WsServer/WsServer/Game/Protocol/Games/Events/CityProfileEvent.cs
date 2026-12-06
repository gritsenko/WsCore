using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

/// <summary>The driver's own Voxel City progress: sent on entering and whenever it changes.</summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class CityProfileEvent : IServerEvent
{
    public static byte TypeId => 163;
    public string GameId = string.Empty;
    public int Money;
    /// <summary>Bit mask of the cars owned (bit = Cars.json id).</summary>
    public byte OwnedCars;
    public byte SelectedCar;
    /// <summary>Damage of every car, whole percent, indexed by car id.</summary>
    public byte[] Damage = [];
    /// <summary>Progress is stored (an identified user); false = lost on leaving.</summary>
    public bool Saved;
    /// <summary>0 = no order.</summary>
    public uint OrderId;
    public byte OrderKind;
    /// <summary>Where to take it.</summary>
    public float OrderX;
    public float OrderZ;
    /// <summary>What delivering it now would pay (car rate, quality and streak; no tip).</summary>
    public int OrderReward;
    /// <summary>The deadline, in the frames' ServerTimeMs.</summary>
    public double OrderDeadlineMs;
    /// <summary>The tip window ends here (70 % of the limit), in ServerTimeMs.</summary>
    public double OrderTipMs;
    /// <summary>Quality of the current order, 40..100 %.</summary>
    public byte Quality;
    /// <summary>Deliveries in a row without damage.</summary>
    public byte Streak;
    public int Deliveries;
    /// <summary>Until this ServerTimeMs no order can be taken (after a cancel).</summary>
    public double CooldownUntilMs;
}

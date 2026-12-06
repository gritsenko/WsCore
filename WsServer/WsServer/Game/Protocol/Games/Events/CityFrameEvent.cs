using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Games.Events;

/// <summary>
/// The Voxel City world at one server tick, for pages that set the drive flag 64 (they get this
/// instead of <see cref="CityTimedSnapshotEvent"/>): drivers, traffic, pedestrians, free orders.
/// </summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class CityFrameEvent : IServerEvent
{
    public static byte TypeId => 162;
    public string GameId = string.Empty;
    public double ServerTimeMs;
    [MemoryPackAllowSerialize]
    public List<CityDriverState> Cars = new();
    [MemoryPackAllowSerialize]
    public List<CityNpcState> Traffic = new();
    [MemoryPackAllowSerialize]
    public List<CityWalkerState> Walkers = new();
    /// <summary>Orders nobody has taken yet.</summary>
    [MemoryPackAllowSerialize]
    public List<CityOrderSpot> Orders = new();
}

[GenerateTypeScript]
[MemoryPackable]
public partial class CityDriverState
{
    public uint ClientId;
    public string Name = string.Empty;
    public float X;
    public float Z;
    public float Heading;
    public float Speed;
    /// <summary>The paint, one of 16, unique among the drivers in the city.</summary>
    public byte Color;
    /// <summary>The car (Cars.json id).</summary>
    public byte Model;
    /// <summary>Damage of this car, whole percent 0..100 — the physics uses exactly this.</summary>
    public byte Damage;
    /// <summary>0 empty, 1 a passenger, 2 a parcel.</summary>
    public byte Cargo;
}

[GenerateTypeScript]
[MemoryPackable]
public partial class CityNpcState
{
    public ushort Id;
    public float X;
    public float Z;
    public float Heading;
    public float Speed;
    public byte Color;
    /// <summary>Stuck too long: drives through everything until it is clear (drawn see-through).</summary>
    public bool Ghost;
}

[GenerateTypeScript]
[MemoryPackable]
public partial class CityWalkerState
{
    public ushort Id;
    public float X;
    public float Z;
    public float Heading;
    /// <summary>0 walking, 1 standing, 2 knocked down, 3 waiting for a taxi.</summary>
    public byte State;
    /// <summary>Which clothes (any byte; the page takes it modulo its looks).</summary>
    public byte Look;
}

[GenerateTypeScript]
[MemoryPackable]
public partial class CityOrderSpot
{
    public uint Id;
    /// <summary>1 a passenger, 2 a parcel.</summary>
    public byte Kind;
    public float X;
    public float Z;
    /// <summary>The base fare (before the car's rate, tips and the streak).</summary>
    public int Reward;
}

using System.Buffers.Binary;
using System.Text;

namespace WsServer.Games;

/// <summary>Voxel City's actions that are not driving (<see cref="CityWire.ActionMessage"/>).</summary>
public static class CityAction
{
    /// <summary>Arg = the car.</summary>
    public const byte Buy = 1;
    /// <summary>Arg = the car.</summary>
    public const byte Select = 2;
    /// <summary>The selected car.</summary>
    public const byte Repair = 3;
    public const byte CancelOrder = 4;
}

/// <summary>A one-off message to one driver (<see cref="CityWire.NoticeMessage"/>): what happened and how much.</summary>
public static class CityNotice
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
    public const byte FreeRepair = 14;
    /// <summary>Set in the arg of <see cref="Delivered"/> when the fare included the tip.</summary>
    public const byte TipFlag = 0x80;
}

/// <summary>
/// Voxel City's own bytes inside the live channel (<c>/live/voxel-city</c>), little-endian.
/// Mirrored by the page's city/net/Wire.ts — the sample bytes in CityWireTests and
/// Wire.test.ts are the same.
///
/// Up (page → server, first byte = kind):
///   Keys   1: u8 keys (bits: 1 forward, 2 reverse, 4 right, 8 left, 16 handbrake) — repeated
///             every 100 ms while driving; the server lets go after 0.4 s without them
///   Hello  2: — "give me a car" (also after every reconnect)
///   Action 3: u8 action (<see cref="CityAction"/>), u8 arg
/// Frame (server → page, latest-wins): see <see cref="Frame"/>.
/// Data (server → page, reliable): Welcome 1, Profile 2, Notice 3.
/// </summary>
public static class CityWire
{
    public const byte KeysMessage = 1, HelloMessage = 2, ActionMessage = 3;
    public const byte FrameMessage = 1;
    public const byte WelcomeMessage = 1, ProfileMessage = 2, NoticeMessage = 3;
    /// <summary>Why the page only watches (Welcome).</summary>
    public const byte WatchNone = 0, WatchOtherTab = 1, WatchFull = 2;
    public const byte KeyMask = 31;
    public const int MaxNameBytes = 32;

    public static float AngleOf(ushort value) => value * MathF.Tau / 65536f;
    public static ushort AngleToU16(float radians)
    {
        var turns = radians / MathF.Tau;
        turns -= MathF.Floor(turns);
        return (ushort)((int)MathF.Round(turns * 65536f) & 0xFFFF);
    }

    // ---- down -----------------------------------------------------------------------------

    /// <summary>u8 1, u32 the own car (= this connection; 0 = watching), u8 why watching.</summary>
    public static byte[] Welcome(uint carId, byte watching)
    {
        var w = new Writer(6);
        w.U8(WelcomeMessage);
        w.U32(carId);
        w.U8(watching);
        return w.ToArray();
    }

    /// <summary>u8 3, u8 kind, i32 amount, u8 arg.</summary>
    public static byte[] Notice(byte kind, int amount, byte arg)
    {
        var w = new Writer(7);
        w.U8(NoticeMessage);
        w.U8(kind);
        w.I32(amount);
        w.U8(arg);
        return w.ToArray();
    }

    /// <summary>
    /// The player's own state: u8 2, i32 money, u8 owned (bit = car), u8 selected, u8 n,
    /// n × u8 damage, u32 deliveries, f64 earned, u8 streak, f64 cooldownUntilMs, then the order:
    /// u32 id (0 = none), u8 kind, f32 x, f32 z, i32 reward (now, no tip), f64 deadlineMs,
    /// f64 tipMs, u8 quality. Times are the frames' serverTimeMs.
    /// </summary>
    public static byte[] Profile(CityProfile profile, CityDriver? driver)
    {
        var order = driver?.Order;
        var w = new Writer(64);
        w.U8(ProfileMessage);
        w.I32(profile.Money);
        w.U8(profile.Owned);
        w.U8(profile.Selected);
        w.U8((byte)profile.Damage.Length);
        foreach (var d in profile.Damage)
            w.U8(d);
        w.U32((uint)Math.Max(0, profile.Deliveries));
        w.F64(profile.Earned);
        w.U8((byte)Math.Min(byte.MaxValue, profile.Streak));
        w.F64(driver?.CooldownUntilMs ?? 0);
        w.U32(order?.Id ?? 0);
        w.U8(order?.Kind ?? 0);
        w.F32(order?.ToX ?? 0);
        w.F32(order?.ToZ ?? 0);
        w.I32(order != null ? CityOrders.PayNow(order, profile.Streak) : 0);
        w.F64(order?.DeadlineMs ?? 0);
        w.F64(order?.TipMs ?? 0);
        w.U8((byte)(order?.Quality ?? 100));
        return w.ToArray();
    }

    /// <summary>
    /// The city now: u8 1, f64 serverTimeMs,
    /// u8 drivers × [u32 id, u8 color, u8 model, u8 damage, u8 cargo, f32 x, f32 z, f32 heading,
    /// f32 speed, f32 slip, u8 n + name UTF-8],
    /// u8 traffic × [u16 id, f32 x, f32 z, u16 heading, f32 speed, u8 color, u8 ghost],
    /// u8 walkers × [u16 id, f32 x, f32 z, u16 heading, u8 state, u8 look],
    /// u8 orders × [u32 id, u8 kind, f32 x, f32 z, i32 reward].
    /// A free passenger also stands at the curb as a walker (id 1000 + order id, waiting).
    /// </summary>
    public static byte[] Frame(CityWorld world, Func<uint, string> nameOf)
    {
        var w = new Writer(1024);
        w.U8(FrameMessage);
        w.F64(world.TimeMs);

        w.U8((byte)Math.Min(byte.MaxValue, world.Drivers.Count));
        var n = 0;
        foreach (var driver in world.Drivers)
        {
            if (n++ == byte.MaxValue)
                break;
            w.U32(driver.ClientId);
            w.U8(driver.Color);
            w.U8(driver.Model);
            w.U8(driver.Damage);
            w.U8(driver.Order?.Kind ?? 0);
            w.F32(driver.X);
            w.F32(driver.Z);
            w.F32(driver.Heading);
            w.F32(driver.Speed);
            w.F32(driver.Slip);
            w.Name(nameOf(driver.ClientId));
        }

        var traffic = world.Traffic.Cars;
        var trafficCount = Math.Min(byte.MaxValue, traffic.Count);
        w.U8((byte)trafficCount);
        for (var i = 0; i < trafficCount; i++)
        {
            var npc = traffic[i];
            w.U16(npc.Id);
            w.F32(npc.X);
            w.F32(npc.Z);
            w.U16(AngleToU16(npc.Heading));
            w.F32(npc.Speed);
            w.U8(npc.Color);
            w.U8(npc.Ghost ? (byte)1 : (byte)0);
        }

        var walkers = world.Walkers.Walkers;
        var free = world.Orders.Free;
        var waiting = 0;
        foreach (var order in free)
            if (order.Kind == CityOrder.Passenger)
                waiting++;
        var walkerCount = Math.Min(byte.MaxValue, walkers.Count + waiting);
        w.U8((byte)walkerCount);
        var written = 0;
        foreach (var walker in walkers)
        {
            if (written++ == walkerCount)
                break;
            w.U16(walker.Id);
            w.F32(walker.X);
            w.F32(walker.Z);
            w.U16(AngleToU16(walker.Heading));
            w.U8(walker.State);
            w.U8(walker.Look);
        }
        foreach (var order in free)
        {
            if (order.Kind != CityOrder.Passenger)
                continue;
            if (written++ == walkerCount)
                break;
            w.U16((ushort)(1000 + order.Id % 60000));
            w.F32(order.X);
            w.F32(order.Z);
            w.U16(AngleToU16(CityOrders.FacingRoad(order.X, order.Z)));
            w.U8(CityWalkers.WaitingForTaxi);
            w.U8((byte)(order.Id * 37));
        }

        var orderCount = Math.Min(byte.MaxValue, free.Count);
        w.U8((byte)orderCount);
        for (var i = 0; i < orderCount; i++)
        {
            var order = free[i];
            w.U32(order.Id);
            w.U8(order.Kind);
            w.F32(order.X);
            w.F32(order.Z);
            w.I32(order.Reward);
        }
        return w.ToArray();
    }

    /// <summary>A growing little-endian writer.</summary>
    private sealed class Writer(int capacity)
    {
        private byte[] _buffer = new byte[Math.Max(16, capacity)];
        private int _length;

        private Span<byte> Take(int n)
        {
            if (_length + n > _buffer.Length)
                Array.Resize(ref _buffer, Math.Max(_buffer.Length * 2, _length + n));
            var span = _buffer.AsSpan(_length, n);
            _length += n;
            return span;
        }

        public void U8(byte v) => Take(1)[0] = v;
        public void U16(ushort v) => BinaryPrimitives.WriteUInt16LittleEndian(Take(2), v);
        public void U32(uint v) => BinaryPrimitives.WriteUInt32LittleEndian(Take(4), v);
        public void I32(int v) => BinaryPrimitives.WriteInt32LittleEndian(Take(4), v);
        public void F32(float v) => BinaryPrimitives.WriteSingleLittleEndian(Take(4), v);
        public void F64(double v) => BinaryPrimitives.WriteDoubleLittleEndian(Take(8), v);

        public void Name(string name)
        {
            var bytes = Encoding.UTF8.GetBytes(name);
            var n = bytes.Length;
            if (n > MaxNameBytes)
            {
                // Cut at a character boundary (UTF-8 continuation bytes are 10xxxxxx).
                n = MaxNameBytes;
                while (n > 0 && (bytes[n] & 0xC0) == 0x80)
                    n--;
            }
            U8((byte)n);
            bytes.AsSpan(0, n).CopyTo(Take(n));
        }

        public byte[] ToArray() => _buffer.AsSpan(0, _length).ToArray();
    }
}

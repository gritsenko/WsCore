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
    /// <summary>Into the stadium's next race (from its gate, without an order).</summary>
    public const byte RaceEnter = 5;
    /// <summary>Out of the lobby / the race, back to the city.</summary>
    public const byte RaceLeave = 6;
    /// <summary>Arg = the weapon.</summary>
    public const byte BuyWeapon = 7;
    /// <summary>Arg = the armour level (the next one).</summary>
    public const byte BuyArmor = 8;
    /// <summary>Arg = the weapon: one pack of its ammo.</summary>
    public const byte BuyAmmo = 9;
    /// <summary>The only player in the lobby starts at once.</summary>
    public const byte RaceStartNow = 10;
    /// <summary>A wrecked car is towed to the garage (<see cref="CityWorld.EvacuationPrice"/>).</summary>
    public const byte Evacuate = 11;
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
    /// <summary>Amount = the prize (place + kills), arg = the place (0-based).</summary>
    public const byte RacePrize = 15;
    /// <summary>Amount = the reward for it (paid with the prize).</summary>
    public const byte RaceKill = 16;
    public const byte RaceDestroyed = 17;
    /// <summary>Arg = the bonus kind (<see cref="CityRace.BonusAmmo"/>…).</summary>
    public const byte RaceBonus = 18;
    /// <summary>Amount = the price, arg = the weapon.</summary>
    public const byte WeaponBought = 19;
    /// <summary>Amount = the price, arg = the level.</summary>
    public const byte ArmorBought = 20;
    /// <summary>Amount = the price, arg = the weapon.</summary>
    public const byte AmmoBought = 21;
    /// <summary>Not at the stadium's gate (or not stopped there).</summary>
    public const byte NotAtStadium = 22;
    /// <summary>A passenger or a parcel on board: deliver it first.</summary>
    public const byte RaceHasOrder = 23;
    /// <summary>The ammo store of that weapon is full.</summary>
    public const byte AmmoFull = 24;
    /// <summary>Towed to the garage. Amount = the price paid; arg = the cargo given back to the pool.</summary>
    public const byte Evacuated = 25;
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
/// Frame (server → page, latest-wins): the city 1 (<see cref="Frame"/>), a race 2 (<see cref="RaceFrame"/>).
/// Data (server → page, reliable): Welcome 1, Profile 2, Notice 3, RaceState 4, RaceSelf 5, RaceResults 6.
/// In a race the keys use all 8 bits (32 the gun, 64 a rocket, 128 a mine).
/// </summary>
public static class CityWire
{
    public const byte KeysMessage = 1, HelloMessage = 2, ActionMessage = 3;
    public const byte FrameMessage = 1, RaceFrameMessage = 2;
    public const byte WelcomeMessage = 1, ProfileMessage = 2, NoticeMessage = 3;
    public const byte RaceStateMessage = 4, RaceSelfMessage = 5, RaceResultsMessage = 6;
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
    /// f64 tipMs, u8 quality. Times are the frames' serverTimeMs. Then the stadium: u8 weapons,
    /// u8 armor, u16 gun ammo, u8 rockets, u8 mines (in store), u32 races, u32 wins.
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
        w.U8(profile.Weapons);
        w.U8(profile.Armor);
        w.U16((ushort)Math.Clamp(profile.Ammo[0], 0, ushort.MaxValue));
        w.U8((byte)Math.Clamp(profile.Ammo[1], 0, byte.MaxValue));
        w.U8((byte)Math.Clamp(profile.Ammo[2], 0, byte.MaxValue));
        w.U32((uint)Math.Max(0, profile.Races));
        w.U32((uint)Math.Max(0, profile.RaceWins));
        return w.ToArray();
    }

    // ---- the stadium ----------------------------------------------------------------------

    /// <summary>
    /// The race this page is in (sent on every change of the lobby / the phase): u8 4, u32 race
    /// (0 = none: back in the city), u8 phase, f32 seconds left of it, u8 laps, u8 capacity,
    /// u8 n × [u32 id, u8 flags (<see cref="Racer.Flags"/>), u8 color, u8 model, u8 n + name].
    /// While gathering only the players are listed; from the start, every car.
    /// </summary>
    public static byte[] RaceState(CityRace? race)
    {
        var w = new Writer(128);
        w.U8(RaceStateMessage);
        w.U32(race == null ? 0 : (uint)race.Id);
        w.U8((byte)(race?.Phase ?? RacePhase.Over));
        w.F32(race?.PhaseLeft ?? 0);
        w.U8((byte)(race?.Rules.Laps ?? 0));
        w.U8((byte)(race?.Rules.Capacity ?? 0));
        var racers = race?.Racers ?? [];
        var count = Math.Min(byte.MaxValue, racers.Count);
        w.U8((byte)count);
        for (var i = 0; i < count; i++)
        {
            var racer = racers[i];
            w.U32(racer.Id);
            w.U8(racer.Flags);
            w.U8(racer.Color);
            w.U8(racer.Model);
            w.Name(racer.Name);
        }
        return w.ToArray();
    }

    /// <summary>
    /// The racer's own panel: u8 5, f32 hp, f32 max hp, u8 weapons, u16 gun, u8 rockets, u8 mines,
    /// u8 lap (0 = before the line), u8 place (0-based), u8 racers, u8 kills, f32 nitro left,
    /// f32 shield left, f32 respawn left, u8 next checkpoint, f32 race seconds.
    /// </summary>
    public static byte[] RaceSelf(CityRace race, Racer racer)
    {
        var w = new Writer(48);
        w.U8(RaceSelfMessage);
        w.F32(racer.Hp);
        w.F32(racer.MaxHp);
        w.U8(racer.Weapons);
        w.U16((ushort)Math.Clamp(racer.Ammo[0], 0, ushort.MaxValue));
        w.U8((byte)Math.Clamp(racer.Ammo[1], 0, byte.MaxValue));
        w.U8((byte)Math.Clamp(racer.Ammo[2], 0, byte.MaxValue));
        w.U8((byte)Math.Clamp(racer.Lap, 0, byte.MaxValue));
        w.U8((byte)racer.Place);
        w.U8((byte)race.Racers.Count);
        w.U8((byte)Math.Min(byte.MaxValue, racer.Kills));
        w.F32(MathF.Max(0, racer.Nitro));
        w.F32(MathF.Max(0, racer.Shield));
        w.F32(MathF.Max(0, racer.Down));
        w.U8((byte)racer.NextCheckpoint);
        w.F32(race.RaceSeconds);
        return w.ToArray();
    }

    /// <summary>
    /// The final table: u8 6, u8 n × [u32 id, u8 place, u8 flags, f32 finish seconds (−1 = did not
    /// finish), u8 kills, i32 prize, u8 n + name], by place.
    /// </summary>
    public static byte[] RaceResults(CityRace race)
    {
        var w = new Writer(256);
        w.U8(RaceResultsMessage);
        var racers = race.Racers.OrderBy(r => r.Place).ToArray();
        w.U8((byte)Math.Min(byte.MaxValue, racers.Length));
        foreach (var racer in racers.Take(byte.MaxValue))
        {
            w.U32(racer.Id);
            w.U8((byte)racer.Place);
            w.U8(racer.Flags);
            w.F32(racer.Finished ? racer.FinishSeconds : -1);
            w.U8((byte)Math.Min(byte.MaxValue, racer.Kills));
            w.I32(racer.Prize);
            w.Name(racer.Name);
        }
        return w.ToArray();
    }

    /// <summary>
    /// A race now: u8 2, f64 serverTimeMs, u8 phase, f32 seconds left of it,
    /// u8 racers × [u32 id, u8 color, u8 model, u8 flags, u8 hp percent, u8 lap, u8 place,
    /// f32 x, f32 z, f32 heading, f32 speed, f32 slip],
    /// u8 shots × [u16 id, u8 kind, f32 x, f32 z, u16 heading],
    /// u8 mines × [u16 id, f32 x, f32 z, u8 armed],
    /// u8 bonuses × [u8 there] (in the track's order).
    /// </summary>
    public static byte[] RaceFrame(CityRace race)
    {
        var w = new Writer(512);
        w.U8(RaceFrameMessage);
        w.F64(race.TimeMs);
        w.U8((byte)race.Phase);
        w.F32(race.PhaseLeft);
        var racers = race.Racers;
        w.U8((byte)Math.Min(byte.MaxValue, racers.Count));
        foreach (var racer in racers.Take(byte.MaxValue))
        {
            w.U32(racer.Id);
            w.U8(racer.Color);
            w.U8(racer.Model);
            w.U8(racer.Flags);
            w.U8((byte)Math.Clamp((int)MathF.Ceiling(racer.Hp * 100 / MathF.Max(1, racer.MaxHp)), 0, 100));
            w.U8((byte)Math.Clamp(racer.Lap, 0, byte.MaxValue));
            w.U8((byte)racer.Place);
            w.F32(racer.X);
            w.F32(racer.Z);
            w.F32(racer.Heading);
            w.F32(racer.Speed);
            w.F32(racer.Slip);
        }
        var shots = race.Shots;
        var shotCount = Math.Min(byte.MaxValue, shots.Count);
        w.U8((byte)shotCount);
        for (var i = 0; i < shotCount; i++)
        {
            var shot = shots[i];
            w.U16(shot.Id);
            w.U8(shot.Kind);
            w.F32(shot.X);
            w.F32(shot.Z);
            w.U16(AngleToU16(shot.Heading));
        }
        var mines = race.Mines;
        var mineCount = Math.Min(byte.MaxValue, mines.Count);
        w.U8((byte)mineCount);
        for (var i = 0; i < mineCount; i++)
        {
            var mine = mines[i];
            w.U16(mine.Id);
            w.F32(mine.X);
            w.F32(mine.Z);
            w.U8(mine.Armed ? (byte)1 : (byte)0);
        }
        var bonuses = race.BonusLeft;
        var bonusCount = Math.Min(byte.MaxValue, bonuses.Count);
        w.U8((byte)bonusCount);
        for (var i = 0; i < bonusCount; i++)
            w.U8(bonuses[i] <= 0 ? (byte)1 : (byte)0);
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

        var present = Math.Min(byte.MaxValue, world.Present);
        w.U8((byte)present);
        var n = 0;
        foreach (var driver in world.Drivers)
        {
            if (driver.Away)
                continue;
            if (n++ == present)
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

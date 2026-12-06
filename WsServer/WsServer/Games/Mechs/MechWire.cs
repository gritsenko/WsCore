using System.Buffers.Binary;
using System.Text;

namespace WsServer.Games.Mechs;

/// <summary>
/// Voxel Mechs' own bytes inside the live channel (GameInputRequest / GameFrameEvent /
/// GameDataEvent `Data`), little-endian. Mirrored by the page's mechs/net/Wire.ts — the
/// sample bytes in MechWireTests and Wire.test.ts are the same.
///
/// Up (page → server, first byte = kind):
///   Input  1: u8 count (1..4), then per step oldest first: u16 seq, i8 moveX, i8 moveZ, u16 aim, u8 buttons
///   Hello  2: u8 kind — "put me on the arena" (also re-sent after a reconnect)
///   Choose 3: u8 kind — the mech to come back as
/// Frame (server → page, latest-wins): see <see cref="Frame"/>.
/// Data (server → page, reliable): Welcome 1, Roster 2, Effects 3, MatchEnd 5, MatchStart 6.
/// </summary>
public static class MechWire
{
    public const byte InputMessage = 1, HelloMessage = 2, ChooseMessage = 3;
    public const byte FrameMessage = 1;
    public const byte WelcomeMessage = 1, RosterMessage = 2, EffectsMessage = 3, MatchEndMessage = 5, MatchStartMessage = 6;

    public const byte WeaponMg = 0, WeaponPlasma = 1, WeaponRockets = 2;
    /// <summary>Impact kinds beyond the weapons: a shot stopped by a dome, a mech blowing up.</summary>
    public const byte ImpactShield = 10, ImpactMech = 11;

    public const byte FlagDead = 1, FlagProtected = 2, FlagAbility = 4, FlagFiring = 8, FlagBot = 16;
    /// <summary>Why the page only watches (Welcome).</summary>
    public const byte WatchNone = 0, WatchOtherTab = 1, WatchFull = 2;

    public const int MaxNameBytes = 32;
    /// <summary>Positions on the wire: 1/64 of a unit.</summary>
    public const float PositionScale = 64;
    public const float VelocityScale = 4;
    public const int MaxStepsPerInput = 4;

    public static byte WeaponKindOf(string kind) => kind switch
    {
        "plasma" => WeaponPlasma,
        "rockets" => WeaponRockets,
        _ => WeaponMg,
    };

    public static float AngleOf(ushort value) => value * MathF.Tau / 65536f;
    public static ushort AngleToU16(float radians)
    {
        var turns = radians / MathF.Tau;
        turns -= MathF.Floor(turns);
        return (ushort)((int)MathF.Round(turns * 65536f) & 0xFFFF);
    }
    public static byte AngleToByte(float radians) => (byte)(AngleToU16(radians) >> 8);

    // ---- up -------------------------------------------------------------------------------

    /// <summary>The steps of an Input message (null if malformed).</summary>
    public static MechInput[]? ReadInput(ReadOnlySpan<byte> data)
    {
        if (data.Length < 2 || data[0] != InputMessage)
            return null;
        int count = data[1];
        if (count is < 1 or > MaxStepsPerInput || data.Length != 2 + count * 7)
            return null;
        var steps = new MechInput[count];
        for (var i = 0; i < count; i++)
        {
            var at = data[(2 + i * 7)..];
            var buttons = at[6];
            if ((buttons & ~(MechInput.FireButton | MechInput.AbilityButton)) != 0)
                return null;
            steps[i] = new MechInput(
                BinaryPrimitives.ReadUInt16LittleEndian(at),
                (sbyte)at[2], (sbyte)at[3],
                BinaryPrimitives.ReadUInt16LittleEndian(at[4..]),
                buttons);
        }
        return steps;
    }

    // ---- down -----------------------------------------------------------------------------

    public static byte[] Welcome(byte mechId, byte watching, int matchNo)
    {
        var w = new Writer(8);
        w.U8(WelcomeMessage);
        w.U8(mechId);
        w.U8(watching);
        w.U16((ushort)matchNo);
        return w.ToArray();
    }

    public static byte[] Roster(MechArena arena)
    {
        var w = new Writer(256);
        w.U8(RosterMessage);
        w.U16((ushort)arena.MatchNo);
        w.U8((byte)arena.Mechs.Count);
        foreach (var m in arena.Mechs)
        {
            w.U8(m.Id);
            w.U8(m.Kind);
            w.U8(m.Color);
            w.U8(m.IsBot ? (byte)1 : (byte)0);
            w.U16((ushort)Math.Clamp(m.Kills, 0, ushort.MaxValue));
            w.U16((ushort)Math.Clamp(m.Deaths, 0, ushort.MaxValue));
            w.U32((uint)Math.Max(0, m.DamageDealt));
            w.Name(m.Name);
        }
        return w.ToArray();
    }

    /// <summary>What happened since the last frame (null when nothing did).</summary>
    public static byte[]? Effects(MechArena arena)
    {
        if (arena.Hits.Count == 0 && arena.Impacts.Count == 0 && arena.Kills.Count == 0 && arena.Pickups.Count == 0)
            return null;
        var hits = Math.Min(arena.Hits.Count, 255);
        var impacts = Math.Min(arena.Impacts.Count, 255);
        var kills = Math.Min(arena.Kills.Count, 255);
        var pickups = Math.Min(arena.Pickups.Count, 255);
        var w = new Writer(5 + hits * 8 + impacts * 5 + kills * 2 + pickups);
        w.U8(EffectsMessage);
        w.U8((byte)hits);
        for (var i = 0; i < hits; i++)
        {
            var h = arena.Hits[i];
            w.U8(h.Attacker);
            w.U8(h.Victim);
            w.U16((ushort)Math.Clamp(h.Damage, 0, ushort.MaxValue));
            w.Pos(h.X);
            w.Pos(h.Z);
        }
        w.U8((byte)impacts);
        for (var i = 0; i < impacts; i++)
        {
            var e = arena.Impacts[i];
            w.U8(e.Kind);
            w.Pos(e.X);
            w.Pos(e.Z);
        }
        w.U8((byte)kills);
        for (var i = 0; i < kills; i++)
        {
            w.U8(arena.Kills[i].Killer);
            w.U8(arena.Kills[i].Victim);
        }
        w.U8((byte)pickups);
        for (var i = 0; i < pickups; i++)
            w.U8(arena.Pickups[i]);
        return w.ToArray();
    }

    public static byte[] MatchEnd(MechArena arena)
        => [MatchEndMessage, (byte)Math.Clamp((int)MathF.Ceiling(arena.PhaseLeft), 0, 255)];

    public static byte[] MatchStart(MechArena arena)
    {
        var w = new Writer(3);
        w.U8(MatchStartMessage);
        w.U16((ushort)arena.MatchNo);
        return w.ToArray();
    }

    /// <summary>
    /// The arena now: u8 1, f64 serverTimeMs, u8 phase, u16 phaseLeft (0.1 s), u8 kits (bit = there),
    /// u8 mechs × [u8 id, u8 kind, u8 flags, i16 x, i16 z (1/64), i8 vx, i8 vz (1/4), u8 legs,
    /// u16 torso, u16 hp, u16 ack, u8 abilityTime (1/20 s), u8 abilityCooldown (1/4 s),
    /// u8 respawnIn (0.1 s)] (19 bytes), u16 shots × [u16 id, u8 kind, i16 x, i16 z, u16 angle] (9 bytes).
    /// </summary>
    public static byte[] Frame(MechArena arena)
    {
        var shots = Math.Min(arena.Projectiles.Count, ushort.MaxValue);
        var w = new Writer(15 + arena.Mechs.Count * 19 + shots * 9);
        w.U8(FrameMessage);
        w.F64(arena.TimeMs);
        w.U8((byte)arena.Phase);
        w.U16((ushort)Math.Clamp((int)MathF.Ceiling(arena.PhaseLeft * 10), 0, ushort.MaxValue));
        var kits = 0;
        for (var i = 0; i < arena.KitTimers.Count && i < 8; i++)
            if (arena.KitTimers[i] <= 0)
                kits |= 1 << i;
        w.U8((byte)kits);
        w.U8((byte)arena.Mechs.Count);
        foreach (var m in arena.Mechs)
        {
            var flags = 0;
            if (m.Dead) flags |= FlagDead;
            if (m.Protected > 0) flags |= FlagProtected;
            if (!m.Dead && m.AbilityTime > 0) flags |= FlagAbility;
            if (!m.Dead && (m.Fire || m.BurstLeft > 0)) flags |= FlagFiring;
            if (m.IsBot) flags |= FlagBot;
            w.U8(m.Id);
            w.U8(m.Kind);
            w.U8((byte)flags);
            w.Pos(m.X);
            w.Pos(m.Z);
            w.I8(m.Vx * VelocityScale);
            w.I8(m.Vz * VelocityScale);
            w.U8(AngleToByte(m.Legs));
            w.U16(AngleToU16(m.Torso));
            w.U16((ushort)Math.Clamp(m.Hp, 0, ushort.MaxValue));
            w.U16(m.Ack);
            w.U8((byte)Math.Clamp((int)MathF.Ceiling(m.AbilityTime * 20), 0, 255));
            w.U8((byte)Math.Clamp((int)MathF.Ceiling(m.AbilityCooldown * 4), 0, 255));
            w.U8((byte)Math.Clamp((int)MathF.Ceiling(m.RespawnIn * 10), 0, 255));
        }
        w.U16((ushort)shots);
        for (var i = 0; i < shots; i++)
        {
            var p = arena.Projectiles[i];
            w.U16(p.Id);
            w.U8(p.Kind);
            w.Pos(p.X);
            w.Pos(p.Z);
            w.U16(AngleToU16(MathF.Atan2(p.Vx, -p.Vz)));
        }
        return w.ToArray();
    }

    /// <summary>A fixed-size little-endian writer (sizes are known up front, names aside).</summary>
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
        public void I8(float v) => Take(1)[0] = (byte)(sbyte)Math.Clamp((int)MathF.Round(v), sbyte.MinValue, sbyte.MaxValue);
        public void U16(ushort v) => BinaryPrimitives.WriteUInt16LittleEndian(Take(2), v);
        public void U32(uint v) => BinaryPrimitives.WriteUInt32LittleEndian(Take(4), v);
        public void F64(double v) => BinaryPrimitives.WriteDoubleLittleEndian(Take(8), v);
        public void Pos(float v) => BinaryPrimitives.WriteInt16LittleEndian(Take(2),
            (short)Math.Clamp((int)MathF.Round(v * PositionScale), short.MinValue, short.MaxValue));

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

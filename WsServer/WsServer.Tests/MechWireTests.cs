using WsServer.Games.Mechs;

namespace WsServer.Tests;

/// <summary>Voxel Mechs' bytes; the samples are the same in WsCore.Client/src/mechs/net/Wire.test.ts.</summary>
public class MechWireTests
{
    [Fact]
    public void An_Input_Message_Reads_Its_Steps_And_Anything_Malformed_Is_Refused()
    {
        byte[] data = [1, 2, 0x05, 0x00, 0x7F, 0x81, 0x00, 0x40, 0x03, 0x06, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0x01];
        var steps = MechWire.ReadInput(data)!;
        Assert.Equal([new MechInput(5, 127, -127, 0x4000, 3), new MechInput(6, 0, 0, 0xFFFF, 1)], steps);

        Assert.Null(MechWire.ReadInput([2, 1, 0, 0, 0, 0, 0, 0, 0])); // not an input
        Assert.Null(MechWire.ReadInput([1, 0])); // no steps
        Assert.Null(MechWire.ReadInput([1, 5, .. new byte[35]])); // too many
        Assert.Null(MechWire.ReadInput(data[..^1])); // short
        Assert.Null(MechWire.ReadInput([1, 1, 0, 0, 0, 0, 0, 0, 4])); // unknown button
    }

    [Fact]
    public void Angles_Go_Round_The_Clock_From_Minus_Z()
    {
        Assert.Equal(0, MechWire.AngleToU16(0));
        Assert.Equal(0x4000, MechWire.AngleToU16(MathF.PI / 2));
        Assert.Equal(0xC000, MechWire.AngleToU16(-MathF.PI / 2));
        Assert.Equal(0, MechWire.AngleToU16(MathF.Tau));
        Assert.Equal(128, MechWire.AngleToByte(MathF.PI));
        Assert.Equal(MathF.PI / 2, MechWire.AngleOf(0x4000), 5);
    }

    [Fact]
    public void Welcome_Roster_And_Frame_Have_The_Sample_Bytes()
    {
        Assert.Equal([1, 3, 0, 2, 0], MechWire.Welcome(3, MechWire.WatchNone, 2));

        var arena = new MechArena(1);
        var mech = arena.Add(9, "Аня", 1)!;
        (mech.Kills, mech.Deaths, mech.DamageDealt, mech.Color) = (2, 1, 300, 5);
        // 2 | match 1 | 1 mech: id 1, kind 1, colour 5, not a bot, kills 2, deaths 1, damage 300, "Аня" (6 bytes)
        Assert.Equal("0201000101010500020001002C01000006D090D0BDD18F", Convert.ToHexString(MechWire.Roster(arena)));

        (mech.X, mech.Z, mech.Vx, mech.Vz) = (1.5f, -2.25f, 4, -0.5f);
        (mech.Legs, mech.Torso, mech.Hp, mech.Ack) = (MathF.PI, MathF.PI / 2, 875, 513);
        (mech.Protected, mech.AbilityTime, mech.AbilityCooldown, mech.Fire) = (1, 0.5f, 10, true);
        arena.AddProjectile(new MechProjectile { Id = 7, Kind = MechWire.WeaponRockets, X = -3, Z = 4.5f, Vx = 0, Vz = 22 });
        // 1 | time 0 | playing, 300.0 s | kits 0b1111 | 1 mech: id 1, kind 1, flags protected+ability+firing,
        // x 96, z -144, vx 16, vz -2, legs 128, torso 0x4000, hp 875, ack 513, ability 10, cooldown 40,
        // respawn 0 | 1 shot: id 7, rockets, x -192, z 288, angle 0x8000
        Assert.Equal(
            "01000000000000000000B80B0F0101010E600070FF10FE8000406B0301020A2800010007000240FF20010080",
            Convert.ToHexString(MechWire.Frame(arena)));
    }
}

using WsServer.Games.Mechs;

namespace WsServer.Tests;

/// <summary>
/// Voxel Mechs' simulation stepped directly (fixed seed): walking and obstacles, abilities,
/// weapons, domes, splash, deaths and respawns, kits, the match clock, the input queue, bots.
/// </summary>
public class MechArenaTests
{
    private const float Dt = 0.033f;
    private static readonly MechRules Rules = MechRules.Default;
    private static readonly MechMap Map = MechMap.Default;
    private const byte Wasp = 0, Guard = 1, Hammer = 2;

    private static MechArena NewArena() => new(seed: 3);

    private static Mech Put(MechArena arena, Mech mech, float x, float z, float? aimAt = null)
    {
        (mech.X, mech.Z, mech.Vx, mech.Vz, mech.Protected) = (x, z, 0, 0, 0);
        mech.Torso = mech.Aim = mech.Legs = aimAt ?? 0;
        return mech;
    }

    private static Mech Add(MechArena arena, uint client, byte kind, float x, float z)
        => Put(arena, arena.Add(client, $"m{client}", kind)!, x, z);

    private static float AngleTo(Mech from, float x, float z) => MathF.Atan2(x - from.X, -(z - from.Z));

    private static void Run(MechArena arena, float seconds)
    {
        for (var t = 0f; t < seconds; t += Dt)
            arena.Tick(Dt);
    }

    // ---- the map -----------------------------------------------------------------------------

    [Fact]
    public void Every_Spawn_And_Kit_Is_Clear_For_The_Largest_Mech_And_Reachable_From_Every_Other()
    {
        var largest = Rules.Mechs.Max(m => m.Radius);
        var points = Map.Spawns.Concat(Map.Kits).ToArray();
        foreach (var p in points)
            Assert.True(Map.IsFree(p.X, p.Z, largest), $"({p.X}, {p.Z}) is blocked");
        var nav = MechNav.For(Map);
        foreach (var a in points)
            foreach (var b in points)
                Assert.NotEmpty(nav.Find(a.X, a.Z, b.X, b.Z));
    }

    // ---- walking -----------------------------------------------------------------------------

    [Fact]
    public void A_Mech_Accelerates_To_Its_Speed_And_Turns_Its_Legs_Where_It_Walks()
    {
        var arena = NewArena();
        var mech = Add(arena, 1, Guard, 0, -32);
        mech.MoveX = 1;
        arena.Tick(Dt);
        Assert.Equal(Rules[Guard].Acceleration * Dt, mech.Vx, 3);
        Run(arena, 1);
        Assert.Equal(Rules[Guard].Speed, mech.Vx, 3);
        Assert.Equal(MathF.PI / 2, mech.Legs, 2); // walking towards +x
    }

    [Fact]
    public void A_Mech_Is_Stopped_By_Obstacles_Slides_Along_Them_And_Stays_In_The_Arena()
    {
        var arena = NewArena();
        // The rocks at (2, -24) span z -25.5..-22.5; walk into them from the north, a bit sideways.
        var mech = Add(arena, 1, Guard, 2, -30);
        mech.MoveZ = 1;
        mech.MoveX = 0.3f;
        Run(arena, 3);
        Assert.True(mech.Z <= -25.5f - Rules[Guard].Radius + 0.01f, $"z = {mech.Z}");
        Assert.True(mech.X > 4, "slides along");

        var edge = Add(arena, 2, Wasp, 40, 0);
        edge.MoveX = 1;
        Run(arena, 3);
        Assert.Equal(Map.Limit - Rules[Wasp].Radius, edge.X, 3);
    }

    [Fact]
    public void The_Walking_Step_Matches_The_Pages_Prediction_Sample()
    {
        // The same steps are in mechs/Motion.test.ts with the same expected end.
        var body = new MechBody { X = -8, Z = -32 };
        var spec = Rules[Wasp];
        for (var i = 0; i < 60; i++)
        {
            var (mx, mz) = i < 20 ? (1f, 0f) : i < 30 ? (0.7f, 0.7f) : (0f, 1f);
            MechMotion.Step(body, mx, mz, ability: i == 22, canAct: true, spec, Dt, Map);
        }
        Assert.Equal(MotionSample.X, body.X, 3);
        Assert.Equal(MotionSample.Z, body.Z, 3);
        Assert.Equal(MotionSample.Vx, body.Vx, 3);
        Assert.Equal(MotionSample.Vz, body.Vz, 3);
        Assert.Equal(MotionSample.Cooldown, body.AbilityCooldown, 3);
    }

    private static class MotionSample
    {
        public const float X = 9.2984f, Z = -25.5975f, Vx = 1.3340f, Vz = 7.3893f, Cooldown = 4.779f;
    }

    // ---- abilities ---------------------------------------------------------------------------

    [Fact]
    public void A_Dash_Covers_Its_Distance_In_Its_Time_Then_Waits_For_Its_Cooldown()
    {
        var arena = NewArena();
        var mech = Add(arena, 1, Wasp, -10, -32);
        mech.MoveX = 1;
        arena.Tick(Dt);
        var start = mech.X;
        mech.Ability = true;
        Run(arena, Rules[Wasp].Ability.Duration + Dt);
        Assert.InRange(mech.X - start, Rules[Wasp].Ability.Power - 0.5f, Rules[Wasp].Ability.Power + 1.5f);
        Assert.False(mech.Dashing);
        Run(arena, 1);
        Assert.InRange(mech.Vx, 0, Rules[Wasp].Speed + 0.01f); // the button is still held: no second dash
        Assert.True(mech.AbilityCooldown > 0);

        var still = Add(arena, 2, Wasp, -10, -40);
        still.Ability = true;
        arena.Tick(Dt);
        Assert.Equal(0, still.AbilityCooldown); // standing still a dash goes nowhere and is not spent
    }

    [Fact]
    public void A_Repair_Gives_Back_Its_Share_Over_Its_Time_And_Never_More_Than_Full()
    {
        var arena = NewArena();
        var mech = Add(arena, 1, Hammer, 0, -32);
        mech.Hp = 100;
        mech.Ability = true;
        Run(arena, Rules[Hammer].Ability.Duration + 0.1f);
        var expected = 100 + Rules[Hammer].Hp * Rules[Hammer].Ability.Power;
        Assert.InRange(mech.Hp, expected - 30, expected + 30);
        mech.Hp = Rules[Hammer].Hp - 10;
        mech.AbilityCooldown = 0;
        Run(arena, 1);
        Assert.Equal(Rules[Hammer].Hp, mech.Hp);
    }

    [Fact]
    public void A_Dome_Stops_Shots_From_Outside_But_Not_Its_Owners()
    {
        var arena = NewArena();
        var guard = Add(arena, 1, Guard, 6, -30);
        var shooter = Add(arena, 2, Guard, -6, -30);
        shooter.Torso = shooter.Aim = AngleTo(shooter, guard.X, guard.Z);
        guard.Torso = guard.Aim = AngleTo(guard, shooter.X, shooter.Z);
        guard.Ability = true;
        arena.Tick(Dt);
        Assert.True(guard.Shielded);
        guard.Ability = false;

        arena.FireOnce(shooter);
        arena.FireOnce(guard);
        Run(arena, 0.6f);
        Assert.Equal(Rules[Guard].Hp, guard.Hp);
        Assert.Contains(arena.Impacts, i => i.Kind == MechWire.ImpactShield);
        Assert.Equal(Rules[Guard].Hp - Rules[Guard].Weapon.Damage, shooter.Hp);
    }

    // ---- weapons -----------------------------------------------------------------------------

    [Fact]
    public void A_Shot_Hits_The_First_Mech_On_Its_Way_Within_Range_And_Not_Through_Obstacles()
    {
        var arena = NewArena();
        var a = Add(arena, 1, Guard, -4, -30);
        var b = Add(arena, 2, Guard, 6, -30);
        a.Torso = AngleTo(a, b.X, b.Z);
        arena.FireOnce(a);
        Run(arena, 0.5f);
        Assert.Equal(Rules[Guard].Hp - Rules[Guard].Weapon.Damage, b.Hp);
        Assert.Equal(Rules[Guard].Weapon.Damage, a.DamageDealt);
        Assert.Single(arena.Hits);

        // Behind the rocks at (2, -24).
        var c = Add(arena, 3, Guard, 2, -18);
        var d = Add(arena, 4, Guard, 2, -30.5f);
        d.Torso = AngleTo(d, c.X, c.Z);
        arena.FireOnce(d);
        Run(arena, 1);
        Assert.Equal(Rules[Guard].Hp, c.Hp);

        // Out of range.
        var far = Add(arena, 5, Wasp, -30, -42);
        var gunner = Add(arena, 6, Wasp, -30 + Rules[Wasp].Weapon.Range + 4, -42);
        gunner.Torso = AngleTo(gunner, far.X, far.Z);
        arena.FireOnce(gunner);
        Run(arena, 1);
        Assert.Equal(Rules[Wasp].Hp, far.Hp);
    }

    [Fact]
    public void Firing_Follows_The_Weapons_Rate_And_A_Salvo_Is_Its_Count_Of_Rockets()
    {
        var arena = NewArena();
        var hammer = Add(arena, 1, Hammer, 0, -40);
        hammer.Torso = hammer.Aim = MathF.PI / 2;
        hammer.Fire = true;
        arena.Tick(Dt);
        Run(arena, 0.3f);
        var salvo = Rules[Hammer].Weapon.Count;
        Assert.Equal(salvo, arena.Projectiles.Count);
        Run(arena, Rules[Hammer].Weapon.Interval - 0.3f);
        Assert.True(arena.Projectiles.Count <= salvo * 2);
    }

    [Fact]
    public void Rockets_Splash_Others_For_Half_But_Never_Their_Owner()
    {
        var arena = NewArena();
        var hammer = Add(arena, 1, Hammer, -6, -30);
        var target = Add(arena, 2, Guard, 6, -30);
        var near = Add(arena, 3, Guard, 6, -27);
        hammer.Torso = AngleTo(hammer, target.X, target.Z);
        arena.FireOnce(hammer);
        Run(arena, 1);
        var rocket = Rules[Hammer].Weapon;
        Assert.Equal(Rules[Guard].Hp - rocket.Damage, target.Hp);
        Assert.Equal(Rules[Guard].Hp - rocket.Damage / 2, near.Hp);
        Assert.Equal(Rules[Hammer].Hp, hammer.Hp);
    }

    // ---- deaths, respawns, kits ----------------------------------------------------------------

    [Fact]
    public void A_Mech_Destroyed_Scores_For_Its_Killer_And_Comes_Back_As_Chosen_With_Protection()
    {
        var arena = NewArena();
        var killer = Add(arena, 1, Guard, -4, -30);
        var victim = Add(arena, 2, Wasp, 6, -30);
        victim.Hp = 10;
        arena.Choose(victim, Hammer);
        killer.Torso = AngleTo(killer, victim.X, victim.Z);
        arena.FireOnce(killer);
        Run(arena, 0.5f);
        Assert.True(victim.Dead);
        Assert.Equal(1, killer.Kills);
        Assert.Equal(1, victim.Deaths);
        Assert.Contains((killer.Id, victim.Id), arena.Kills);
        Assert.Contains(arena.Impacts, i => i.Kind == MechWire.ImpactMech);

        Run(arena, Rules.RespawnSeconds);
        Assert.False(victim.Dead);
        Assert.Equal(Hammer, victim.Kind);
        Assert.Equal(Rules[Hammer].Hp, victim.Hp);
        Assert.Contains(Map.Spawns, s => MathF.Abs(s.X - victim.X) < 0.01f && MathF.Abs(s.Z - victim.Z) < 0.01f);
        Assert.True(victim.Protected > 0);
        arena.Damage(victim, killer.Id, 100, victim.X, victim.Z);
        Assert.Equal(Rules[Hammer].Hp, victim.Hp); // protected
        arena.FireOnce(victim);
        Assert.Equal(0, victim.Protected); // firing ends it
    }

    [Fact]
    public void A_Kit_Heals_A_Hurt_Mech_And_Comes_Back_Later()
    {
        var arena = NewArena();
        var kit = Map.Kits[0];
        var full = Add(arena, 1, Guard, kit.X, kit.Z);
        arena.Tick(Dt);
        Assert.Empty(arena.Pickups); // nothing to heal
        full.Hp = 100;
        arena.Tick(Dt);
        Assert.Equal(100 + (int)(Rules[Guard].Hp * Rules.KitHealShare), full.Hp);
        Assert.Single(arena.Pickups);
        Assert.True(arena.KitTimers[0] > 0);
        full.Hp = 100;
        Run(arena, Rules.KitRespawnSeconds + 0.1f);
        Assert.True(full.Hp > 100);
    }

    // ---- the match ---------------------------------------------------------------------------

    [Fact]
    public void The_Match_Ends_On_Time_Shows_Results_Then_Starts_Afresh()
    {
        var arena = new MechArena(3, Rules with { MatchSeconds = 2, ResultsSeconds = 1 });
        var a = Add(arena, 1, Guard, 0, -32);
        a.Kills = 3;
        a.MoveX = 1;
        Run(arena, 2.05f);
        Assert.Equal(MechArena.MatchPhase.Results, arena.Phase);
        Assert.True(arena.MatchEnded);
        var x = a.X;
        Run(arena, 0.5f);
        Assert.Equal(x, a.X); // frozen
        Run(arena, 0.6f);
        Assert.Equal(MechArena.MatchPhase.Playing, arena.Phase);
        Assert.Equal(2, arena.MatchNo);
        Assert.Equal(0, a.Kills);
        Assert.True(arena.MatchStarted);
    }

    [Fact]
    public void Input_Steps_Are_Applied_One_Per_Step_Without_Repeats_And_The_Queue_Stays_Short()
    {
        var arena = NewArena();
        var mech = Add(arena, 1, Guard, 0, -32);
        MechInput Step(ushort seq, sbyte x = 0) => new(seq, x, 0, 0, 0);
        arena.Queue(mech, [Step(1, 127), Step(2, 127)]);
        arena.Queue(mech, [Step(1), Step(2), Step(3, 127)]); // 1 and 2 again: skipped
        arena.Tick(Dt);
        Assert.Equal(1, mech.Ack);
        Assert.Equal(1, mech.MoveX, 3);
        arena.Tick(Dt);
        arena.Tick(Dt);
        Assert.Equal(3, mech.Ack);
        arena.Tick(Dt); // nothing queued: the last step holds
        Assert.Equal(3, mech.Ack);
        Assert.Equal(1, mech.MoveX, 3);

        arena.Queue(mech, [Step(4), Step(5), Step(6), Step(7)]);
        arena.Queue(mech, [Step(8), Step(9)]);
        arena.Tick(Dt);
        Assert.Equal(6, mech.Ack); // 4 and 5 dropped: at most four wait
        arena.Queue(mech, [Step(65535)]); // far behind (wrapped): old
        arena.Queue(mech, [Step(2)]);
        Run(arena, 0.2f);
        Assert.Equal(9, mech.Ack);
    }

    // ---- bots --------------------------------------------------------------------------------

    [Fact]
    public void Bots_Hunt_Walk_Around_Obstacles_And_Fight()
    {
        var arena = NewArena();
        var human = arena.Add(1, "Ann", Guard)!;
        for (var i = 0; i < 7; i++)
            arena.Add(0, $"bot{i}", (byte)(i % 3));
        var start = arena.Mechs.ToDictionary(m => m.Id, m => (m.X, m.Z));
        var travelled = arena.Mechs.ToDictionary(m => m.Id, _ => 0f);
        for (var t = 0f; t < 90; t += Dt)
        {
            var before = arena.Mechs.ToDictionary(m => m.Id, m => (m.X, m.Z));
            arena.Tick(Dt);
            foreach (var m in arena.Mechs)
            {
                if (!m.Dead)
                    travelled[m.Id] += MathF.Sqrt(MechArena.Dist2(before[m.Id].X, before[m.Id].Z, m.X, m.Z));
                if (!m.Dead)
                    Assert.True(Map.IsFree(m.X, m.Z, m.Spec.Radius - 0.05f), $"{m.Name} inside something at ({m.X}, {m.Z})");
            }
        }
        var kills = arena.Mechs.Sum(m => m.Kills);
        Assert.True(kills >= 4, $"only {kills} kills in 90 s");
        foreach (var bot in arena.Mechs.Where(m => m.IsBot))
        {
            Assert.True(travelled[bot.Id] > 40, $"{bot.Name} walked only {travelled[bot.Id]}");
            Assert.True(bot.DamageDealt > 0, $"{bot.Name} never hit anything");
        }
        Assert.True(human.Deaths > 0); // a mech standing still is found
    }

    [Fact]
    public void A_Bot_Hits_A_Person_Softer_Than_A_Bot()
    {
        var arena = NewArena();
        var human = arena.Add(1, "Ann", Guard)!;
        var bot = arena.Add(0, "bot", Guard)!;
        var other = arena.Add(0, "bot2", Guard)!;
        human.Protected = bot.Protected = other.Protected = 0;
        arena.Damage(human, bot.Id, 100, human.X, human.Z);
        arena.Damage(other, bot.Id, 100, other.X, other.Z);
        Assert.Equal(human.Spec.Hp - (int)(100 * MechArena.BotDamageToHumans), human.Hp);
        Assert.Equal(other.Spec.Hp - 100, other.Hp);
        arena.Damage(bot, human.Id, 100, bot.X, bot.Z); // a person hits at full strength
        Assert.Equal(bot.Spec.Hp - 100, bot.Hp);
    }

    [Fact]
    public void A_Person_Is_Never_Hunted_By_The_Whole_Pack()
    {
        var arena = NewArena();
        var human = arena.Add(1, "Ann", Guard)!; // stands still, never fires back
        for (var i = 0; i < 7; i++)
            arena.Add(0, $"bot{i}", (byte)(i % 3));
        var most = 0;
        for (var t = 0f; t < 60; t += Dt)
        {
            arena.Tick(Dt);
            var hunters = arena.Mechs.Count(m => m.IsBot && !m.Dead && m.BotTarget == human.Id);
            most = Math.Max(most, hunters);
        }
        Assert.InRange(most, 1, MechArena.MaxBotsOnHuman);
    }
}

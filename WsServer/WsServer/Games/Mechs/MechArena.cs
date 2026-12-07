namespace WsServer.Games.Mechs;

/// <summary>One input step of a player: the stick, the aim and the buttons (MechWire.Input).</summary>
public readonly record struct MechInput(ushort Seq, sbyte MoveX, sbyte MoveZ, ushort Aim, byte Buttons)
{
    public const byte FireButton = 1, AbilityButton = 2;
}

public sealed class Mech : MechBody
{
    public byte Id;
    /// <summary>The connection that drives it (0 = a bot).</summary>
    public uint ClientId;
    public bool IsBot => ClientId == 0;
    public string Name = string.Empty;
    public byte Kind;
    /// <summary>What it comes back as after the next death (the player's choice).</summary>
    public byte NextKind;
    public byte Color;
    public MechSpec Spec = MechRules.Default[0];

    /// <summary>Headings, radians (0 = towards −z, clockwise seen from above): legs, torso, wanted aim.</summary>
    public float Legs, Torso, Aim;
    public float MoveX, MoveZ;
    public bool Fire, Ability;
    /// <summary>The last input step applied (players), told back in every frame.</summary>
    public ushort Ack;
    internal ushort LastQueued;
    internal bool AnyQueued;
    internal readonly Queue<MechInput> Inputs = new();

    public int Hp;
    public float Reload, BurstTimer;
    public int BurstLeft, Barrel;
    internal float HealCarry;
    public bool Dead;
    public float RespawnIn;
    /// <summary>Seconds of spawn protection left (lost on the first shot).</summary>
    public float Protected;
    public int Kills, Deaths, DamageDealt;
    /// <summary>When it was last hit (arena time, seconds) and by whom — for the bots.</summary>
    public float LastHitAt = -100;
    public byte LastAttacker;
    internal MechBrain? Brain;
    /// <summary>Whom a bot is going for (0 = nobody, or not a bot).</summary>
    public byte BotTarget => Brain?.Target ?? 0;

    public bool Shielded => !Dead && Spec.Ability.Kind == "shield" && AbilityTime > 0;
    public bool Repairing => !Dead && Spec.Ability.Kind == "repair" && AbilityTime > 0;
    public bool Dashing => !Dead && Spec.Ability.Kind == "dash" && AbilityTime > 0;
}

public sealed class MechProjectile
{
    public ushort Id;
    public byte Kind; // MechWire.WeaponKind
    public byte Owner;
    public float X, Z, Vx, Vz, Life, Splash;
    public int Damage;
    /// <summary>Where it was fired: a dome around that point does not stop it.</summary>
    public float OriginX, OriginZ;
}

public readonly record struct MechHit(byte Attacker, byte Victim, int Damage, float X, float Z);
public readonly record struct MechImpact(byte Kind, float X, float Z);

/// <summary>
/// Voxel Mechs without sockets: a free-for-all arena of up to <see cref="MaxMechs"/> mechs
/// (players and bots), their shots, repair kits and the match clock. Stepped by
/// <see cref="MechsGame"/> on the tick thread; seeded for tests. What happened during a step is
/// left in <see cref="Hits"/>, <see cref="Impacts"/>, <see cref="Kills"/> and <see cref="Pickups"/>
/// until the adapter takes it.
/// </summary>
public sealed class MechArena
{
    public const int MaxMechs = 8;
    /// <summary>Queued input steps beyond this are dropped (a page that ran ahead).</summary>
    public const int MaxQueuedInputs = 4;
    public const int HumanColors = 12;

    public enum MatchPhase : byte { Playing = 0, Results = 1 }

    public readonly MechRules Rules;
    public readonly MechMap Map;
    private readonly Random _random;
    private readonly List<Mech> _mechs = new();
    private readonly List<MechProjectile> _projectiles = new();
    private readonly float[] _kitTimers;
    private ushort _nextProjectile = 1;

    public IReadOnlyList<Mech> Mechs => _mechs;
    public IReadOnlyList<MechProjectile> Projectiles => _projectiles;
    /// <summary>Seconds until each kit is back (≤ 0 = there).</summary>
    public IReadOnlyList<float> KitTimers => _kitTimers;
    public MatchPhase Phase { get; private set; } = MatchPhase.Playing;
    /// <summary>Seconds left of the match, or of the results screen.</summary>
    public float PhaseLeft { get; private set; }
    public float Time { get; private set; }
    public double TimeMs => Time * 1000.0;
    /// <summary>Incremented when a match starts (pages reset their scoreboards on it).</summary>
    public int MatchNo { get; private set; } = 1;

    public readonly List<MechHit> Hits = new();
    public readonly List<MechImpact> Impacts = new();
    public readonly List<(byte Killer, byte Victim)> Kills = new();
    public readonly List<byte> Pickups = new();
    /// <summary>Names, kinds, colours or scores changed: the roster goes out again.</summary>
    public bool RosterChanged;
    /// <summary>The match ended this step (the results go out).</summary>
    public bool MatchEnded;
    public bool MatchStarted;

    public MechArena(int seed, MechRules? rules = null, MechMap? map = null)
    {
        Rules = rules ?? MechRules.Default;
        Map = map ?? MechMap.Default;
        _random = new Random(seed);
        _kitTimers = new float[Map.Kits.Length];
        PhaseLeft = Rules.MatchSeconds;
    }

    /// <summary>Puts a shot on the arena as it is (tests and wire samples).</summary>
    public void AddProjectile(MechProjectile projectile) => _projectiles.Add(projectile);

    /// <summary>Fires one shot of the mech's weapon now, along its torso (tests).</summary>
    public void FireOnce(Mech mech) => Shoot(mech);

    public Mech? Find(byte id) => _mechs.Find(m => m.Id == id);
    public Mech? FindClient(uint clientId) => clientId == 0 ? null : _mechs.Find(m => m.ClientId == clientId);
    public int Humans => _mechs.Count(m => !m.IsBot);
    public int Bots => _mechs.Count(m => m.IsBot);

    /// <summary>A new mech on the arena (null when it is full). Spawns at once.</summary>
    public Mech? Add(uint clientId, string name, byte kind)
    {
        if (_mechs.Count >= MaxMechs)
            return null;
        var mech = new Mech
        {
            Id = FreeId(),
            ClientId = clientId,
            Name = name,
            Kind = ClampKind(kind),
            NextKind = ClampKind(kind),
            Color = clientId == 0 ? (byte)(HumanColors + _random.Next(4)) : FreeColor(),
        };
        if (clientId == 0)
            mech.Brain = new MechBrain(_random.Next());
        _mechs.Add(mech);
        Respawn(mech);
        RosterChanged = true;
        return mech;
    }

    public void Remove(byte id)
    {
        if (_mechs.RemoveAll(m => m.Id == id) > 0)
            RosterChanged = true;
    }

    public void Rename(Mech mech, string name)
    {
        if (mech.Name == name)
            return;
        mech.Name = name;
        RosterChanged = true;
    }

    /// <summary>
    /// The mech goes to another connection (the player back after a drop, or their other tab):
    /// that page numbers its steps afresh, so what was queued and acknowledged is forgotten.
    /// </summary>
    public void Reseat(Mech mech, uint clientId)
    {
        mech.ClientId = clientId;
        mech.Inputs.Clear();
        mech.AnyQueued = false;
        mech.Ack = 0;
        mech.MoveX = mech.MoveZ = 0;
        mech.Fire = mech.Ability = false;
    }

    /// <summary>The kind the mech comes back as (at once while it is dead).</summary>
    public void Choose(Mech mech, byte kind)
    {
        mech.NextKind = ClampKind(kind);
    }

    /// <summary>
    /// Input steps from a page, oldest first, the newest numbered <paramref name="newest"/>. Steps
    /// already queued (the page repeats the last few in every message) are skipped.
    /// </summary>
    public void Queue(Mech mech, ReadOnlySpan<MechInput> steps)
    {
        foreach (var step in steps)
        {
            if (mech.AnyQueued && (short)(step.Seq - mech.LastQueued) <= 0)
                continue;
            mech.Inputs.Enqueue(step);
            mech.LastQueued = step.Seq;
            mech.AnyQueued = true;
        }
        while (mech.Inputs.Count > MaxQueuedInputs)
            mech.Inputs.Dequeue();
    }

    public void Tick(float dt)
    {
        Time += dt;
        PhaseLeft -= dt;
        if (Phase == MatchPhase.Results)
        {
            foreach (var mech in _mechs)
            {
                mech.Inputs.Clear();
                mech.Vx = mech.Vz = 0;
            }
            if (PhaseLeft <= 0)
                StartMatch();
            return;
        }
        if (PhaseLeft <= 0)
        {
            EndMatch();
            return;
        }

        for (var i = 0; i < _kitTimers.Length; i++)
            _kitTimers[i] -= dt;

        foreach (var mech in _mechs)
        {
            if (mech.IsBot)
                mech.Brain!.Think(this, mech, dt);
            else if (mech.Inputs.TryDequeue(out var input))
                Apply(mech, input);
            if (mech.Dead)
            {
                mech.RespawnIn -= dt;
                if (mech.RespawnIn <= 0)
                    Respawn(mech);
                continue;
            }
            StepMech(mech, dt);
        }
        Separate();
        StepProjectiles(dt);
        PickKits();
    }

    private void Apply(Mech mech, MechInput input)
    {
        mech.MoveX = input.MoveX / 127f;
        mech.MoveZ = input.MoveZ / 127f;
        mech.Aim = MechWire.AngleOf(input.Aim);
        mech.Fire = (input.Buttons & MechInput.FireButton) != 0;
        mech.Ability = (input.Buttons & MechInput.AbilityButton) != 0;
        mech.Ack = input.Seq;
    }

    private void StepMech(Mech mech, float dt)
    {
        var spec = mech.Spec;
        mech.Protected = MathF.Max(0, mech.Protected - dt);
        MechMotion.Step(mech, mech.MoveX, mech.MoveZ, mech.Ability, true, spec, dt, Map);

        if (mech.Repairing)
        {
            mech.HealCarry += spec.Hp * spec.Ability.Power / spec.Ability.Duration * dt;
            var heal = (int)mech.HealCarry;
            mech.HealCarry -= heal;
            mech.Hp = Math.Min(spec.Hp, mech.Hp + heal);
        }

        var speed = MathF.Sqrt(mech.Vx * mech.Vx + mech.Vz * mech.Vz);
        if (speed > 0.5f)
            mech.Legs = TurnTowards(mech.Legs, MathF.Atan2(mech.Vx, -mech.Vz), spec.LegTurn * MathF.PI / 180 * dt);
        mech.Torso = TurnTowards(mech.Torso, mech.Aim, spec.TorsoTurn * MathF.PI / 180 * dt);

        var weapon = spec.Weapon;
        mech.Reload = MathF.Max(0, mech.Reload - dt);
        if (mech.BurstLeft == 0 && mech.Fire && mech.Reload <= 0)
        {
            mech.Reload = weapon.Interval;
            mech.BurstLeft = weapon.Count;
            mech.BurstTimer = 0;
        }
        if (mech.BurstLeft > 0)
        {
            mech.BurstTimer -= dt;
            while (mech.BurstLeft > 0 && mech.BurstTimer <= 0)
            {
                Shoot(mech);
                mech.BurstLeft--;
                mech.BurstTimer += weapon.BurstInterval > 0 ? weapon.BurstInterval : dt;
            }
        }
    }

    private void Shoot(Mech mech)
    {
        var weapon = mech.Spec.Weapon;
        mech.Protected = 0;
        var spread = (float)(_random.NextDouble() * 2 - 1) * weapon.Spread * MathF.PI / 180;
        var angle = mech.Torso + spread;
        var (fx, fz) = (MathF.Sin(mech.Torso), -MathF.Cos(mech.Torso));
        // Barrels to the left and right in turn (the side vector is forward turned clockwise).
        var side = weapon.Barrels * (mech.Barrel++ % 2 == 0 ? 1 : -1);
        var x = mech.X - fz * side + fx * 0.3f;
        var z = mech.Z + fx * side + fz * 0.3f;
        _projectiles.Add(new MechProjectile
        {
            Id = _nextProjectile,
            Kind = MechWire.WeaponKindOf(weapon.Kind),
            Owner = mech.Id,
            X = x,
            Z = z,
            OriginX = mech.X,
            OriginZ = mech.Z,
            Vx = MathF.Sin(angle) * weapon.Speed,
            Vz = -MathF.Cos(angle) * weapon.Speed,
            Life = weapon.Range / weapon.Speed,
            Damage = weapon.Damage,
            Splash = weapon.Splash,
        });
        _nextProjectile = (ushort)(_nextProjectile == ushort.MaxValue ? 1 : _nextProjectile + 1);
    }

    /// <summary>Mechs push each other apart, half each, then back out of the obstacles.</summary>
    private void Separate()
    {
        for (var i = 0; i < _mechs.Count; i++)
        {
            var a = _mechs[i];
            if (a.Dead)
                continue;
            for (var j = i + 1; j < _mechs.Count; j++)
            {
                var b = _mechs[j];
                if (b.Dead)
                    continue;
                var dx = b.X - a.X;
                var dz = b.Z - a.Z;
                var min = a.Spec.Radius + b.Spec.Radius;
                var d2 = dx * dx + dz * dz;
                if (d2 >= min * min)
                    continue;
                var d = MathF.Sqrt(d2);
                if (d < 1e-4f)
                {
                    dx = 1;
                    dz = 0;
                    d = 1;
                }
                var push = (min - MathF.Sqrt(d2)) / 2;
                a.X -= dx / d * push;
                a.Z -= dz / d * push;
                b.X += dx / d * push;
                b.Z += dz / d * push;
                Map.Resolve(ref a.X, ref a.Z, a.Spec.Radius);
                Map.Resolve(ref b.X, ref b.Z, b.Spec.Radius);
            }
        }
    }

    private void StepProjectiles(float dt)
    {
        for (var i = _projectiles.Count - 1; i >= 0; i--)
        {
            var p = _projectiles[i];
            var step = MathF.Min(dt, p.Life);
            var dx = p.Vx * step;
            var dz = p.Vz * step;
            var best = Map.Cast(p.X, p.Z, p.X + dx, p.Z + dz);
            Mech? victim = null;
            Mech? dome = null;
            foreach (var mech in _mechs)
            {
                if (mech.Dead || mech.Id == p.Owner)
                    continue;
                if (mech.Shielded)
                {
                    var r = mech.Spec.Ability.Power;
                    if (Dist2(p.OriginX, p.OriginZ, mech.X, mech.Z) > r * r)
                    {
                        var ts = SegmentCircle(p.X, p.Z, dx, dz, mech.X, mech.Z, r);
                        if (ts < best)
                        {
                            best = ts;
                            dome = mech;
                            victim = null;
                            continue;
                        }
                    }
                }
                var t = SegmentCircle(p.X, p.Z, dx, dz, mech.X, mech.Z, mech.Spec.Radius);
                if (t < best)
                {
                    best = t;
                    victim = mech;
                    dome = null;
                }
            }

            p.Life -= step;
            if (best < 1)
            {
                var hx = p.X + dx * best;
                var hz = p.Z + dz * best;
                _projectiles.RemoveAt(i);
                if (dome != null)
                {
                    Impacts.Add(new MechImpact(MechWire.ImpactShield, hx, hz));
                    continue;
                }
                Impacts.Add(new MechImpact(p.Kind, hx, hz));
                if (victim != null)
                    Damage(victim, p.Owner, p.Damage, hx, hz);
                if (p.Splash > 0)
                    Splash(hx, hz, p, victim);
                continue;
            }
            p.X += dx;
            p.Z += dz;
            if (p.Life <= 0)
            {
                _projectiles.RemoveAt(i);
                if (p.Splash > 0)
                {
                    // A rocket that ran out of fuel goes off where it is.
                    Impacts.Add(new MechImpact(p.Kind, p.X, p.Z));
                    Splash(p.X, p.Z, p, null);
                }
            }
        }
    }

    private void Splash(float x, float z, MechProjectile p, Mech? direct)
    {
        foreach (var mech in _mechs)
        {
            if (mech.Dead || mech == direct || mech.Id == p.Owner)
                continue;
            var reach = p.Splash + mech.Spec.Radius;
            if (Dist2(x, z, mech.X, mech.Z) > reach * reach)
                continue;
            // A dome keeps out a blast that went off outside it.
            if (mech.Shielded && Dist2(x, z, mech.X, mech.Z) > mech.Spec.Ability.Power * mech.Spec.Ability.Power)
                continue;
            if (!Map.LineOfSight(x, z, mech.X, mech.Z) && Map.Cast(x, z, mech.X, mech.Z) < 0.8f)
                continue;
            Damage(mech, p.Owner, p.Damage / 2, mech.X, mech.Z);
        }
    }

    /// <summary>The share of its damage a bot deals to a person (the bots are there to be beaten).</summary>
    public const float BotDamageToHumans = 0.65f;
    /// <summary>Bots going for the same person at once, at most (unless it shot them first).</summary>
    public const int MaxBotsOnHuman = 2;

    public void Damage(Mech victim, byte attackerId, int amount, float x, float z)
    {
        if (victim.Dead || victim.Protected > 0 || amount <= 0 || victim.Id == attackerId)
            return;
        var attacker = Find(attackerId);
        if (attacker is { IsBot: true } && !victim.IsBot)
            amount = Math.Max(1, (int)MathF.Round(amount * BotDamageToHumans));
        var dealt = Math.Min(amount, victim.Hp);
        victim.Hp -= dealt;
        victim.LastHitAt = Time;
        victim.LastAttacker = attackerId;
        if (attacker != null)
            attacker.DamageDealt += dealt;
        Hits.Add(new MechHit(attackerId, victim.Id, dealt, x, z));
        if (victim.Hp > 0)
            return;
        victim.Dead = true;
        victim.RespawnIn = Rules.RespawnSeconds;
        victim.Deaths++;
        victim.AbilityTime = 0;
        victim.BurstLeft = 0;
        victim.Vx = victim.Vz = 0;
        if (attacker != null)
            attacker.Kills++;
        Kills.Add((attackerId, victim.Id));
        Impacts.Add(new MechImpact(MechWire.ImpactMech, victim.X, victim.Z));
        RosterChanged = true;
    }

    private void PickKits()
    {
        for (var i = 0; i < Map.Kits.Length; i++)
        {
            if (_kitTimers[i] > 0)
                continue;
            var kit = Map.Kits[i];
            foreach (var mech in _mechs)
            {
                var reach = Rules.KitRadius + mech.Spec.Radius;
                if (mech.Dead || mech.Hp >= mech.Spec.Hp || Dist2(kit.X, kit.Z, mech.X, mech.Z) > reach * reach)
                    continue;
                mech.Hp = Math.Min(mech.Spec.Hp, mech.Hp + (int)(mech.Spec.Hp * Rules.KitHealShare));
                _kitTimers[i] = Rules.KitRespawnSeconds;
                Pickups.Add(mech.Id);
                break;
            }
        }
    }

    public void Respawn(Mech mech)
    {
        if (mech.Kind != mech.NextKind)
            RosterChanged = true;
        mech.Kind = mech.NextKind;
        mech.Spec = Rules[mech.Kind];
        mech.Hp = mech.Spec.Hp;
        mech.Dead = false;
        mech.RespawnIn = 0;
        mech.Protected = Rules.SpawnProtectionSeconds;
        mech.Vx = mech.Vz = 0;
        mech.AbilityTime = mech.AbilityCooldown = 0;
        mech.Reload = 0;
        mech.BurstLeft = 0;
        mech.HealCarry = 0;
        var (x, z) = SpawnPoint(mech);
        mech.X = x;
        mech.Z = z;
        mech.Legs = mech.Torso = mech.Aim = MathF.Atan2(-x, z);
    }

    /// <summary>The free spawn point farthest from every other living mech (ties at random).</summary>
    private (float X, float Z) SpawnPoint(Mech mech)
    {
        var best = -1f;
        var bestPoint = Map.Spawns[0];
        var start = _random.Next(Map.Spawns.Length);
        for (var k = 0; k < Map.Spawns.Length; k++)
        {
            var point = Map.Spawns[(start + k) % Map.Spawns.Length];
            var nearest = float.MaxValue;
            foreach (var other in _mechs)
                if (other != mech && !other.Dead)
                    nearest = MathF.Min(nearest, Dist2(point.X, point.Z, other.X, other.Z));
            if (nearest > best)
            {
                best = nearest;
                bestPoint = point;
            }
        }
        var x = bestPoint.X;
        var z = bestPoint.Z;
        Map.Resolve(ref x, ref z, mech.Spec.Radius);
        return (x, z);
    }

    private void StartMatch()
    {
        Phase = MatchPhase.Playing;
        PhaseLeft = Rules.MatchSeconds;
        MatchNo++;
        _projectiles.Clear();
        Array.Clear(_kitTimers);
        foreach (var mech in _mechs)
        {
            mech.Kills = mech.Deaths = mech.DamageDealt = 0;
            mech.Dead = true; // out of the way of the spawn choice of those placed before
        }
        foreach (var mech in _mechs)
            Respawn(mech);
        MatchStarted = true;
        RosterChanged = true;
    }

    private void EndMatch()
    {
        Phase = MatchPhase.Results;
        PhaseLeft = Rules.ResultsSeconds;
        _projectiles.Clear();
        foreach (var mech in _mechs)
        {
            mech.Fire = mech.Ability = false;
            mech.BurstLeft = 0;
            mech.MoveX = mech.MoveZ = 0;
        }
        MatchEnded = true;
    }

    /// <summary>Ends the match now (tests, and an arena left without players).</summary>
    public void EndMatchNow() => EndMatch();

    /// <summary>Starts a fresh match now (an arena that somebody enters after it slept).</summary>
    public void Restart() => StartMatch();

    private byte FreeId()
    {
        for (byte id = 1; id < byte.MaxValue; id++)
            if (Find(id) == null)
                return id;
        throw new InvalidOperationException("no free mech id");
    }

    private byte FreeColor()
    {
        for (byte c = 0; c < HumanColors; c++)
            if (!_mechs.Exists(m => !m.IsBot && m.Color == c))
                return c;
        return 0;
    }

    private byte ClampKind(byte kind) => kind < Rules.Count ? kind : (byte)0;

    public static float TurnTowards(float from, float to, float maxStep)
    {
        var delta = MathF.IEEERemainder(to - from, MathF.Tau);
        if (MathF.Abs(delta) <= maxStep)
            return MathF.IEEERemainder(to, MathF.Tau);
        return MathF.IEEERemainder(from + MathF.Sign(delta) * maxStep, MathF.Tau);
    }

    public static float Dist2(float x0, float z0, float x1, float z1)
    {
        var dx = x1 - x0;
        var dz = z1 - z0;
        return dx * dx + dz * dz;
    }

    /// <summary>Where along the segment (0..1) it enters the circle; 1 = never (inside at the start = 0).</summary>
    public static float SegmentCircle(float x, float z, float dx, float dz, float cx, float cz, float r)
    {
        var fx = x - cx;
        var fz = z - cz;
        var c = fx * fx + fz * fz - r * r;
        if (c <= 0)
            return 0;
        var a = dx * dx + dz * dz;
        if (a < 1e-12f)
            return 1;
        var b = 2 * (fx * dx + fz * dz);
        var disc = b * b - 4 * a * c;
        if (disc < 0)
            return 1;
        var t = (-b - MathF.Sqrt(disc)) / (2 * a);
        return t is >= 0 and <= 1 ? t : 1;
    }
}

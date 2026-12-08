namespace WsServer.Games;

public enum RacePhase : byte
{
    /// <summary>Waiting for racers (the lobby: the shop, the countdown to the start).</summary>
    Gathering = 0,
    /// <summary>On the grid, the lights counting down: nobody moves.</summary>
    Countdown = 1,
    Racing = 2,
    /// <summary>The results on screen; the race is over.</summary>
    Results = 3,
    /// <summary>Gone: the racers are back in the city.</summary>
    Over = 4,
}

/// <summary>A car in a race: a player's (by connection) or a bot.</summary>
public sealed class Racer : CarBody
{
    public const byte FlagBot = 1, FlagDown = 2, FlagShield = 4, FlagNitro = 8, FlagFinished = 16;

    /// <summary>The connection for a player; bots have ids from <see cref="CityRace.BotIds"/>.</summary>
    public uint Id { get; internal set; }
    public required string Name;
    /// <summary>The player's progress (null for a bot): ammo is taken from it and the prize paid to it.</summary>
    public CityProfile? Profile;
    /// <summary>Drives the car: a bot's, or a player's who left the race.</summary>
    public RaceBrain? Brain;
    public byte Color;
    public byte Model;
    public required CityCar Spec;
    public byte Keys;
    public float Hp, MaxHp;
    public byte Weapons = 1;
    public readonly int[] Ammo = new int[3];
    internal readonly float[] Cooldown = new float[3];
    /// <summary>The sample of the track the car is at (the hint for the next search).</summary>
    public int Index;
    /// <summary>Arc length along the lap.</summary>
    public float S;
    public int Lap;
    public int NextCheckpoint;
    public bool Finished;
    public float FinishSeconds;
    /// <summary>The place now (0 = leading); final once the race is over.</summary>
    public int Place;
    public int Kills;
    /// <summary>Seconds until a destroyed car is back on the track (0 = driving).</summary>
    public float Down;
    public float Shield;
    public float Nitro;
    /// <summary>The player left: a bot drives on, and the player gets nothing.</summary>
    public bool Left;
    public int Prize;
    /// <summary>Something the racer's own panel shows changed (health, ammo, lap…).</summary>
    public bool Dirty = true;
    /// <summary>How the player's car was made faster or slower (bots drive a little slower).</summary>
    internal float SpeedScale = 1;

    public bool IsBot => Profile == null;
    public bool Driving => Down <= 0;

    public byte Flags => (byte)((IsBot ? FlagBot : 0) | (Down > 0 ? FlagDown : 0) | (Shield > 0 ? FlagShield : 0)
        | (Nitro > 0 ? FlagNitro : 0) | (Finished ? FlagFinished : 0));
}

/// <summary>A bullet or a rocket on its way.</summary>
public sealed class RaceShot
{
    public ushort Id;
    public byte Kind;
    public float X, Z, Heading;
    public required Racer Owner;
    public Racer? Target;
    public float Left;
    public int Index;
}

public sealed class RaceMine
{
    public ushort Id;
    public float X, Z;
    public required Racer Owner;
    public float Age;
    public bool Armed;
}

/// <summary>
/// One race at the stadium, without sockets (<see cref="CityStadium"/> and the session do the
/// rest), seeded so a test can step it. Tick thread only.
/// </summary>
public sealed class CityRace
{
    /// <summary>Bots are numbered from here, out of the connections' way.</summary>
    public const uint BotIds = 0xB0700000;
    /// <summary>A shot hits a car this close to its middle.</summary>
    public const float HitRadius = 1.6f;
    /// <summary>Where a shot leaves the car: this far ahead of the middle (a mine: behind).</summary>
    public const float Muzzle = 2.6f;
    /// <summary>A shot leaving the track by this much beyond the wall's line has hit the wall.</summary>
    public const float WallSlack = 0.6f;
    public const int MaxMinesPerRacer = 6;
    /// <summary>How far round the gun aims, radians either side (a little spread).</summary>
    public const float Spread = 0.025f;
    /// <summary>The rocket locks onto a car ahead within this angle.</summary>
    public const float LockAngle = 0.6f;

    public const byte KeyGun = 32, KeyRocket = 64, KeyMine = 128;

    public const byte ShotBullet = 0, ShotRocket = 1;

    private readonly RaceRules _rules;
    private readonly RaceTrack _track;
    private readonly CityCars _cars;
    private readonly Random _random;
    private readonly List<Racer> _racers = new();
    private readonly List<RaceShot> _shots = new();
    private readonly List<RaceMine> _mines = new();
    private readonly float[] _bonusLeft;
    private readonly List<Racer> _ranked = new();
    private readonly Func<float, float, float> _depth;
    private Racer? _stepping;
    private ushort _nextShot = 1;
    private float _phaseLeft;
    private float _sinceFirstFinish = -1;

    public int Id { get; }
    public RacePhase Phase { get; private set; } = RacePhase.Gathering;
    /// <summary>Seconds left of the phase (the countdown, the results; the grace after the first finish).</summary>
    public float PhaseLeft => _phaseLeft;
    /// <summary>Seconds since the start.</summary>
    public float RaceSeconds { get; private set; }
    public double TimeMs { get; private set; }
    public IReadOnlyList<Racer> Racers => _racers;
    public IReadOnlyList<RaceShot> Shots => _shots;
    public IReadOnlyList<RaceMine> Mines => _mines;
    /// <summary>Seconds until each of the track's bonuses is back (0 = there).</summary>
    public IReadOnlyList<float> BonusLeft => _bonusLeft;
    public RaceRules Rules => _rules;
    public RaceTrack Track => _track;
    public int Humans => _racers.Count(r => !r.IsBot && !r.Left);
    /// <summary>Bumped by every change the lobby / the results show (the phase, who is in).</summary>
    public int Revision { get; private set; }

    /// <summary>A one-off for a player: kind (<see cref="CityNotice"/>), amount, argument.</summary>
    public Action<Racer, byte, int, byte>? Notice;

    public CityRace(int id, int seed, RaceRules? rules = null, RaceTrack? track = null, CityCars? cars = null)
    {
        Id = id;
        _rules = rules ?? RaceRules.Default;
        _track = track ?? RaceTrack.Default;
        _cars = cars ?? CityCars.Default;
        _random = new Random(seed);
        _bonusLeft = new float[_track.Bonuses.Count];
        _phaseLeft = _rules.GatherSeconds;
        _depth = (x, z) => Depth(x, z, _stepping);
    }

    public Racer? Find(uint id)
    {
        foreach (var racer in _racers)
            if (racer.Id == id)
                return racer;
        return null;
    }

    /// <summary>A player joins while the race gathers; false when it is full or already under way.</summary>
    public bool Join(uint id, string name, CityProfile profile, byte color)
    {
        if (Phase != RacePhase.Gathering || Humans >= _rules.Capacity || Find(id) != null)
            return false;
        var model = profile.Selected;
        _racers.Add(new Racer
        {
            Id = id,
            Name = name,
            Profile = profile,
            Color = color,
            Model = model,
            Spec = _cars[model],
        });
        Revision++;
        return true;
    }

    /// <summary>
    /// A player goes (back to the city, or the connection is gone): out of the lobby, or a bot
    /// drives the car on with nothing paid. A race without players ends.
    /// </summary>
    public void Leave(uint id)
    {
        if (Find(id) is not { IsBot: false } racer)
            return;
        Revision++;
        if (Phase == RacePhase.Gathering)
        {
            _racers.Remove(racer);
            return;
        }
        if (racer.Left)
            return;
        // Ammo taken for the race goes back (after the results it already has).
        if (Phase is RacePhase.Countdown or RacePhase.Racing)
            ReturnAmmo(racer);
        racer.Left = true;
        racer.Brain = new RaceBrain(_random.Next());
        racer.Id = BotIds + 100 + (uint)_racers.IndexOf(racer);
        if (Humans == 0)
            Over();
    }

    public bool Rekey(uint from, uint to)
    {
        if (from == to || Find(to) != null || Find(from) is not { IsBot: false, Left: false } racer)
            return false;
        racer.Id = to;
        racer.Dirty = true;
        return true;
    }

    /// <summary>The only player in the lobby need not wait for others.</summary>
    public bool StartNow(uint id)
    {
        if (Phase != RacePhase.Gathering || Humans != 1 || Find(id) is not { IsBot: false })
            return false;
        Start();
        return true;
    }

    public void SetKeys(uint id, byte keys)
    {
        if (Find(id) is { IsBot: false, Left: false } racer)
            racer.Keys = keys;
    }

    public void Tick(float dt)
    {
        TimeMs += dt * 1000d;
        switch (Phase)
        {
            case RacePhase.Gathering:
                if (Humans == 0)
                {
                    Over();
                    return;
                }
                if ((_phaseLeft -= dt) <= 0)
                    Start();
                return;
            case RacePhase.Countdown:
                if ((_phaseLeft -= dt) <= 0)
                {
                    Phase = RacePhase.Racing;
                    Revision++;
                }
                return;
            case RacePhase.Racing:
                Race(dt);
                return;
            case RacePhase.Results:
                // The cars roll on to a stop behind the line while the results are shown.
                foreach (var racer in _racers)
                    if (racer.Driving)
                        Drive(racer, 0, dt);
                if ((_phaseLeft -= dt) <= 0)
                    Over();
                return;
        }
    }

    // ---- phases -------------------------------------------------------------------------------

    private void Start()
    {
        // The players on the grid in the order they came, then bots to fill it.
        var bots = 0;
        var names = _rules.Bots.Names.OrderBy(_ => _random.Next()).ToArray();
        while (_racers.Count < _rules.Capacity && _racers.Count < _track.Grid.Count)
        {
            var model = (byte)_random.Next(_cars.Count);
            var bot = new Racer
            {
                Id = BotIds + (uint)bots,
                Name = names.Length > 0 ? names[bots % names.Length] : $"Бот {bots + 1}",
                Model = model,
                Spec = _cars[model],
                Brain = new RaceBrain(_random.Next()),
                SpeedScale = _rules.Bots.Speed[0] + (float)_random.NextDouble() * (_rules.Bots.Speed[1] - _rules.Bots.Speed[0]),
            };
            // A bot's loadout: the gun always, rockets and mines now and then, some armour.
            bot.Weapons = (byte)(1 | (_random.Next(2) == 0 ? 2 : 0) | (_random.Next(2) == 0 ? 4 : 0));
            bot.Ammo[RaceRules.Gun] = _rules.Weapons[RaceRules.Gun].Free + 80;
            bot.Ammo[RaceRules.Rockets] = (bot.Weapons & 2) != 0 ? 4 : 0;
            bot.Ammo[RaceRules.Mines] = (bot.Weapons & 4) != 0 ? 3 : 0;
            bot.MaxHp = _rules.MaxHp(_random.Next(3), bot.Spec.Durability);
            _racers.Add(bot);
            bots++;
        }
        var used = 0;
        foreach (var racer in _racers)
            if (!racer.IsBot)
                used |= 1 << racer.Color;
        var color = 0;
        for (var i = 0; i < _racers.Count; i++)
        {
            var racer = _racers[i];
            var (x, z, heading) = _track.Grid[i];
            racer.X = x;
            racer.Z = z;
            racer.Heading = heading;
            racer.Speed = racer.Slip = 0;
            var place = _track.Locate(x, z);
            racer.Index = place.Index;
            racer.S = place.S;
            racer.Lap = 0;
            racer.NextCheckpoint = 0;
            if (racer.Profile is { } profile)
                Equip(racer, profile);
            else
            {
                while ((used & (1 << color)) != 0)
                    color++;
                racer.Color = (byte)(color % 16);
                used |= 1 << color;
            }
            racer.Hp = racer.MaxHp;
            racer.Dirty = true;
        }
        Phase = RacePhase.Countdown;
        _phaseLeft = _rules.CountdownSeconds;
        Revision++;
        Rank();
    }

    /// <summary>A player's car for the race: its armour and weapons, the ammo from the store plus the free rounds.</summary>
    private void Equip(Racer racer, CityProfile profile)
    {
        racer.Model = profile.Selected;
        racer.Spec = _cars[racer.Model];
        racer.MaxHp = _rules.MaxHp(profile.Armor, racer.Spec.Durability);
        racer.Weapons = (byte)(profile.Weapons | 1);
        for (var w = 0; w < _rules.Weapons.Length && w < racer.Ammo.Length; w++)
        {
            var weapon = _rules.Weapons[w];
            var owned = (racer.Weapons & (1 << w)) != 0;
            racer.Ammo[w] = owned ? Math.Min(weapon.Max, weapon.Free + profile.Ammo[w]) : 0;
            if (owned)
                profile.Ammo[w] = 0;
        }
        profile.Revision++;
    }

    /// <summary>What is left beyond the free rounds goes back to the store.</summary>
    private void ReturnAmmo(Racer racer)
    {
        if (racer.Profile is not { } profile || racer.Left)
            return;
        for (var w = 0; w < _rules.Weapons.Length && w < racer.Ammo.Length; w++)
        {
            if ((racer.Weapons & (1 << w)) == 0)
                continue;
            var weapon = _rules.Weapons[w];
            profile.Ammo[w] = Math.Min(weapon.Max, profile.Ammo[w] + Math.Max(0, racer.Ammo[w] - weapon.Free));
        }
        profile.Revision++;
    }

    /// <summary>The race is decided: places fixed, prizes paid to the players still in it.</summary>
    private void End()
    {
        Rank();
        Phase = RacePhase.Results;
        _phaseLeft = _rules.ResultsSeconds;
        Revision++;
        foreach (var racer in _racers)
        {
            racer.Dirty = true;
            if (racer.IsBot || racer.Left || racer.Profile is not { } profile)
                continue;
            ReturnAmmo(racer);
            // Only a racer who finished (or was still in it at the end) is placed: every one is.
            racer.Prize = _rules.Reward(racer.Place) + racer.Kills * _rules.KillReward;
            profile.Money += racer.Prize;
            profile.Earned += racer.Prize;
            profile.Races++;
            if (racer.Place == 0)
                profile.RaceWins++;
            profile.Revision++;
            Notice?.Invoke(racer, CityNotice.RacePrize, racer.Prize, (byte)racer.Place);
        }
    }

    private void Over()
    {
        if (Phase == RacePhase.Over)
            return;
        // Players leaving a lobby that never started keep their ammo (none was taken).
        if (Phase is RacePhase.Countdown or RacePhase.Racing)
            foreach (var racer in _racers)
                ReturnAmmo(racer);
        Phase = RacePhase.Over;
        Revision++;
    }

    // ---- the race -----------------------------------------------------------------------------

    private void Race(float dt)
    {
        RaceSeconds += dt;
        foreach (var racer in _racers)
        {
            if (racer.Brain is { } brain)
                racer.Keys = brain.Think(racer, this, dt);
            if (!racer.Driving)
            {
                if ((racer.Down -= dt) <= 0)
                    Respawn(racer);
                continue;
            }
            var before = racer.S;
            Drive(racer, racer.Finished ? (byte)(racer.Keys & CityWire.KeyMask) : racer.Keys, dt);
            Progress(racer, before);
            if (!racer.Finished)
                Fire(racer, dt);
            if (racer.Shield > 0 && (racer.Shield -= dt) <= 0)
                racer.Dirty = true;
            if (racer.Nitro > 0 && (racer.Nitro -= dt) <= 0)
                racer.Dirty = true;
        }
        Fly(dt);
        TickMines(dt);
        Bonuses(dt);
        Rank();

        var allIn = true;
        foreach (var racer in _racers)
            if (!racer.IsBot && !racer.Left && !racer.Finished)
                allIn = false;
        if (_sinceFirstFinish >= 0)
        {
            _sinceFirstFinish += dt;
            _phaseLeft = MathF.Max(0, _rules.FinishGraceSeconds - _sinceFirstFinish);
        }
        if (allIn || _sinceFirstFinish >= _rules.FinishGraceSeconds || RaceSeconds >= _rules.MaxSeconds)
            End();
    }

    private void Drive(Racer racer, byte keys, float dt)
    {
        var spec = racer.Spec;
        if (racer.SpeedScale != 1 || racer.Nitro > 0)
        {
            var boost = racer.Nitro > 0 ? 1 + _rules.Bonus.NitroSpeed : 1;
            var push = racer.Nitro > 0 ? 1 + _rules.Bonus.NitroAcceleration : 1;
            spec = spec with { MaxSpeed = spec.MaxSpeed * racer.SpeedScale * boost, Acceleration = spec.Acceleration * push };
        }
        _stepping = racer;
        var impact = CityPhysics.Step(racer, keys, dt, _cars, spec, 0, _depth);
        _stepping = null;
        if (impact > 0 && Phase == RacePhase.Racing)
        {
            var percent = CityPhysics.Damage(impact, racer.Spec);
            if (percent > 0)
                Hurt(racer, percent * _rules.WallDamage * racer.MaxHp / 100f, null);
        }
    }

    /// <summary>Laps by the checkpoints in order: a car going the wrong way, or round them, gains nothing.</summary>
    private void Progress(Racer racer, float before)
    {
        var place = _track.Locate(racer.X, racer.Z, racer.Index);
        racer.Index = place.Index;
        racer.S = place.S;
        var moved = _track.Ahead(before, place.S);
        if (moved <= 0)
            return;
        var checkpoint = _track.Checkpoints[racer.NextCheckpoint];
        var ahead = _track.Ahead(before, checkpoint);
        if (ahead <= 0 || ahead > moved)
            return;
        racer.Dirty = true;
        if (racer.NextCheckpoint == 0)
        {
            racer.Lap++;
            if (racer.Lap > _rules.Laps && !racer.Finished)
            {
                racer.Finished = true;
                racer.FinishSeconds = RaceSeconds;
                racer.Lap = _rules.Laps;
                if (_sinceFirstFinish < 0)
                    _sinceFirstFinish = 0;
                Revision++;
            }
        }
        racer.NextCheckpoint = (racer.NextCheckpoint + 1) % _track.Checkpoints.Count;
    }

    /// <summary>How far round the lap a racer is (more = ahead), finishing order apart.</summary>
    public float Distance(Racer racer)
    {
        var s = racer.S;
        if (racer.NextCheckpoint == 1 && s > _track.Length / 2)
            s -= _track.Length;
        else if (racer.NextCheckpoint == 0 && racer.Lap > 0 && s < _track.Length / 2)
            s += _track.Length;
        return (racer.Lap - 1) * _track.Length + s;
    }

    private void Rank()
    {
        _ranked.Clear();
        _ranked.AddRange(_racers);
        _ranked.Sort((a, b) =>
        {
            if (a.Finished != b.Finished)
                return a.Finished ? -1 : 1;
            if (a.Finished)
                return a.FinishSeconds.CompareTo(b.FinishSeconds);
            return Distance(b).CompareTo(Distance(a));
        });
        for (var i = 0; i < _ranked.Count; i++)
            if (_ranked[i].Place != i)
            {
                _ranked[i].Place = i;
                _ranked[i].Dirty = true;
            }
    }

    // ---- weapons ------------------------------------------------------------------------------

    private void Fire(Racer racer, float dt)
    {
        for (var w = 0; w < racer.Cooldown.Length; w++)
            if (racer.Cooldown[w] > 0)
                racer.Cooldown[w] -= dt;
        if ((racer.Keys & KeyGun) != 0 && Ready(racer, RaceRules.Gun))
            Shoot(racer, ShotBullet, (float)(_random.NextDouble() * 2 - 1) * Spread, null);
        if ((racer.Keys & KeyRocket) != 0 && Ready(racer, RaceRules.Rockets))
            Shoot(racer, ShotRocket, 0, LockOn(racer));
        if ((racer.Keys & KeyMine) != 0 && Ready(racer, RaceRules.Mines))
            Drop(racer);
    }

    private bool Ready(Racer racer, int weapon)
    {
        if ((racer.Weapons & (1 << weapon)) == 0 || racer.Ammo[weapon] <= 0 || racer.Cooldown[weapon] > 0)
            return false;
        racer.Ammo[weapon]--;
        racer.Cooldown[weapon] = _rules.Weapons[weapon].Interval;
        racer.Dirty = true;
        return true;
    }

    private void Shoot(Racer racer, byte kind, float spread, Racer? target)
    {
        var heading = racer.Heading + spread;
        var (sin, cos) = MathF.SinCos(racer.Heading);
        var weapon = _rules.Weapons[kind == ShotBullet ? RaceRules.Gun : RaceRules.Rockets];
        _shots.Add(new RaceShot
        {
            Id = NextId(),
            Kind = kind,
            X = racer.X + sin * Muzzle,
            Z = racer.Z - cos * Muzzle,
            Heading = heading,
            Owner = racer,
            Target = target,
            Left = weapon.Range,
            Index = racer.Index,
        });
    }

    /// <summary>The nearest car ahead within the rocket's lock angle and range.</summary>
    public Racer? LockOn(Racer racer, float angle = LockAngle)
    {
        Racer? best = null;
        var bestDistance = _rules.Weapons[RaceRules.Rockets].Range;
        foreach (var other in _racers)
        {
            if (other == racer || !other.Driving || other.Finished)
                continue;
            var dx = other.X - racer.X;
            var dz = other.Z - racer.Z;
            var distance = MathF.Sqrt(dx * dx + dz * dz);
            if (distance >= bestDistance)
                continue;
            var off = MathF.Abs(MathF.IEEERemainder(MathF.Atan2(dx, -dz) - racer.Heading, MathF.Tau));
            if (off > angle)
                continue;
            best = other;
            bestDistance = distance;
        }
        return best;
    }

    private void Drop(Racer racer)
    {
        var count = 0;
        RaceMine? oldest = null;
        foreach (var mine in _mines)
            if (mine.Owner == racer)
            {
                count++;
                oldest ??= mine;
            }
        if (count >= MaxMinesPerRacer && oldest != null)
            _mines.Remove(oldest);
        var (sin, cos) = MathF.SinCos(racer.Heading);
        _mines.Add(new RaceMine { Id = NextId(), X = racer.X - sin * Muzzle, Z = racer.Z + cos * Muzzle, Owner = racer });
    }

    private ushort NextId()
    {
        var id = _nextShot++;
        if (_nextShot == 0)
            _nextShot = 1;
        return id;
    }

    private void Fly(float dt)
    {
        for (var i = _shots.Count - 1; i >= 0; i--)
        {
            var shot = _shots[i];
            var weapon = _rules.Weapons[shot.Kind == ShotBullet ? RaceRules.Gun : RaceRules.Rockets];
            if (shot.Target is { } target && weapon.Homing > 0)
            {
                if (!target.Driving)
                    shot.Target = null;
                else
                {
                    var want = MathF.Atan2(target.X - shot.X, -(target.Z - shot.Z));
                    var off = MathF.IEEERemainder(want - shot.Heading, MathF.Tau);
                    shot.Heading += Math.Clamp(off, -weapon.Homing * dt, weapon.Homing * dt);
                }
            }
            var step = MathF.Min(weapon.Speed * dt, shot.Left);
            var (sin, cos) = MathF.SinCos(shot.Heading);
            var dx = sin * step;
            var dz = -cos * step;
            var hit = FirstHit(shot, dx, dz, out var t);
            var x = shot.X + dx * t;
            var z = shot.Z + dz * t;
            var place = _track.Locate(x, z, shot.Index);
            shot.Index = place.Index;
            var wall = place.Distance > _track.HalfWidth + WallSlack;
            shot.X = x;
            shot.Z = z;
            shot.Left -= step * t;
            if (hit == null && !wall && shot.Left > 0.01f)
                continue;
            _shots.RemoveAt(i);
            if (shot.Kind == ShotRocket)
                Blast(x, z, weapon, shot.Owner, hit);
            else if (hit != null)
                Hurt(hit, weapon.Damage, shot.Owner);
        }
    }

    /// <summary>The first car the shot's move from (X, Z) by (dx, dz) passes through; <paramref name="t"/> = how far along (1 = the whole move).</summary>
    private Racer? FirstHit(RaceShot shot, float dx, float dz, out float t)
    {
        t = 1;
        Racer? first = null;
        var length2 = dx * dx + dz * dz;
        if (length2 <= 0)
            return null;
        foreach (var racer in _racers)
        {
            if (racer == shot.Owner || !racer.Driving)
                continue;
            // Where along the move the shot is nearest the car, and whether that is within its radius.
            var along = Math.Clamp(((racer.X - shot.X) * dx + (racer.Z - shot.Z) * dz) / length2, 0, 1);
            var px = shot.X + dx * along - racer.X;
            var pz = shot.Z + dz * along - racer.Z;
            if (px * px + pz * pz > HitRadius * HitRadius || along >= t)
                continue;
            t = along;
            first = racer;
        }
        return first;
    }

    private void Blast(float x, float z, RaceWeapon weapon, Racer owner, Racer? direct)
    {
        foreach (var racer in _racers)
        {
            if (!racer.Driving)
                continue;
            var distance = racer == direct ? 0 : MathF.Sqrt((racer.X - x) * (racer.X - x) + (racer.Z - z) * (racer.Z - z));
            if (distance > weapon.Splash)
                continue;
            // The owner's own blast hurts less (a rocket fired at a wall point-blank, a mine laid and hit).
            var share = 1 - 0.5f * distance / MathF.Max(0.01f, weapon.Splash);
            Hurt(racer, weapon.Damage * share * (racer == owner ? 0.5f : 1), racer == owner ? null : owner);
            // A blast shoves the car away.
            if (distance > 0.01f)
            {
                var push = 6 * share;
                var ax = (racer.X - x) / distance;
                var az = (racer.Z - z) / distance;
                var (sin, cos) = MathF.SinCos(racer.Heading);
                racer.Speed += (ax * sin - az * cos) * push;
                racer.Slip += (ax * cos + az * sin) * push;
            }
        }
    }

    private void TickMines(float dt)
    {
        var weapon = _rules.Weapons[RaceRules.Mines];
        for (var i = _mines.Count - 1; i >= 0; i--)
        {
            var mine = _mines[i];
            mine.Age += dt;
            if (mine.Age >= weapon.Life)
            {
                _mines.RemoveAt(i);
                continue;
            }
            if (!mine.Armed)
            {
                mine.Armed = mine.Age >= weapon.Arm;
                if (!mine.Armed)
                    continue;
            }
            foreach (var racer in _racers)
            {
                if (!racer.Driving)
                    continue;
                var dx = racer.X - mine.X;
                var dz = racer.Z - mine.Z;
                if (dx * dx + dz * dz > weapon.Trigger * weapon.Trigger)
                    continue;
                _mines.RemoveAt(i);
                Blast(mine.X, mine.Z, weapon, mine.Owner, racer);
                break;
            }
        }
    }

    private void Bonuses(float dt)
    {
        var rules = _rules.Bonus;
        var bonuses = _track.Bonuses;
        for (var i = 0; i < bonuses.Count; i++)
        {
            if (_bonusLeft[i] > 0)
            {
                _bonusLeft[i] = MathF.Max(0, _bonusLeft[i] - dt);
                continue;
            }
            var (bx, bz, kind) = bonuses[i];
            foreach (var racer in _racers)
            {
                if (!racer.Driving || racer.Finished)
                    continue;
                var dx = racer.X - bx;
                var dz = racer.Z - bz;
                if (dx * dx + dz * dz > rules.Radius * rules.Radius)
                    continue;
                Take(racer, kind);
                _bonusLeft[i] = rules.Respawn;
                break;
            }
        }
    }

    public const byte BonusAmmo = 0, BonusRepair = 1, BonusNitro = 2, BonusShield = 3;

    private void Take(Racer racer, byte kind)
    {
        var rules = _rules.Bonus;
        switch (kind)
        {
            case BonusAmmo:
                Give(racer, RaceRules.Gun, rules.Gun);
                Give(racer, RaceRules.Rockets, rules.Rockets);
                Give(racer, RaceRules.Mines, rules.Mines);
                break;
            case BonusRepair:
                racer.Hp = MathF.Min(racer.MaxHp, racer.Hp + rules.Repair);
                break;
            case BonusNitro:
                racer.Nitro = rules.NitroSeconds;
                break;
            case BonusShield:
                racer.Shield = MathF.Max(racer.Shield, rules.ShieldSeconds);
                break;
        }
        racer.Dirty = true;
        Notice?.Invoke(racer, CityNotice.RaceBonus, 0, kind);
    }

    private void Give(Racer racer, int weapon, int count)
    {
        if ((racer.Weapons & (1 << weapon)) != 0)
            racer.Ammo[weapon] = Math.Min(_rules.Weapons[weapon].Max, racer.Ammo[weapon] + count);
    }

    /// <summary>Damage to a racer; <paramref name="attacker"/> = who gets the kill.</summary>
    public void Hurt(Racer racer, float amount, Racer? attacker)
    {
        if (!racer.Driving || racer.Shield > 0 || racer.Finished || amount <= 0 || Phase != RacePhase.Racing)
            return;
        if (attacker is { IsBot: true } && !racer.IsBot && !racer.Left)
            amount *= _rules.Bots.DamageToHumans;
        racer.Hp -= amount;
        racer.Dirty = true;
        if (racer.Hp > 0)
            return;
        racer.Hp = 0;
        racer.Down = _rules.RespawnSeconds;
        racer.Speed = racer.Slip = 0;
        racer.Nitro = 0;
        if (attacker != null && attacker != racer)
        {
            attacker.Kills++;
            attacker.Dirty = true;
            Notice?.Invoke(attacker, CityNotice.RaceKill, _rules.KillReward, 0);
        }
        Notice?.Invoke(racer, CityNotice.RaceDestroyed, 0, 0);
    }

    /// <summary>Back on the track at the last checkpoint passed, whole and shielded for a moment.</summary>
    private void Respawn(Racer racer)
    {
        var checkpoints = _track.Checkpoints;
        var last = (racer.NextCheckpoint - 1 + checkpoints.Count) % checkpoints.Count;
        // Not yet over the line: just short of it.
        var s = racer.Lap == 0 ? _track.Length - 8 : checkpoints[last];
        var (x, z, heading, index) = _track.At(s);
        var (sin, cos) = MathF.SinCos(heading);
        foreach (var offset in (ReadOnlySpan<float>)[0, 4, -4, 7, -7])
        {
            var px = x + cos * offset;
            var pz = z + sin * offset;
            if (Depth(px, pz, racer) > 0 && offset != -7)
                continue;
            x = px;
            z = pz;
            break;
        }
        racer.X = x;
        racer.Z = z;
        racer.Heading = heading;
        racer.Speed = racer.Slip = 0;
        racer.Index = index;
        racer.S = _track.Locate(x, z, index).S;
        racer.Down = 0;
        racer.Hp = racer.MaxHp;
        racer.Shield = _rules.ShieldAfterRespawn;
        racer.Dirty = true;
    }

    /// <summary>How deep a car at (x, z) would be in a wall or another car; ≤ 0 = free.</summary>
    public float Depth(float x, float z, Racer? self)
    {
        var depth = _track.Depth(x, z, self?.Index ?? -1);
        foreach (var other in _racers)
        {
            if (other == self || !other.Driving)
                continue;
            depth = MathF.Max(depth, 2 * CityMap.CarRadius - MathF.Sqrt((x - other.X) * (x - other.X) + (z - other.Z) * (z - other.Z)));
        }
        return depth;
    }
}

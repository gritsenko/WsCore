namespace WsServer.Games;

/// <summary>
/// A bot at the stadium: the same keys a player presses, so it drives by the same physics.
/// It follows the centre line in a lane of its own, brakes before a bend by how sharp it is,
/// steers round mines, backs out when stuck, and fires at what is in front (or drops a mine
/// on what is close behind). Weaker against people on purpose: it waits longer before firing
/// at a person, fires in bursts with pauses and needs a straighter line (the race also takes a
/// share off a bot's damage to people — <see cref="RaceBotRules.DamageToHumans"/>).
/// </summary>
public sealed class RaceBrain(int seed)
{
    /// <summary>Steering dead zone, radians: inside it the wheel is straight.</summary>
    public const float SteerDeadZone = 0.035f;

    private readonly Random _random = new(seed);
    private float _lane = float.NaN;
    private float _laneTarget;
    private float _laneTimer;
    private float _stuck;
    private float _backing;
    private int _backSteer;
    private float _aimed;
    private float _burst;
    private float _rocketWait = 1.5f;
    private float _mineWait = 2;

    public byte Think(Racer self, CityRace race, float dt)
    {
        var track = race.Track;
        if (float.IsNaN(_lane))
            _lane = _laneTarget = (float)(_random.NextDouble() * 2 - 1) * (track.HalfWidth - 4);

        // Backing out of a wall: reverse with the wheel the other way, for a moment.
        if (_backing > 0)
        {
            _backing -= dt;
            return (byte)(2 | (_backSteer > 0 ? 4 : 8));
        }

        var speed = self.Speed;
        // Now and then a new lane; away from a mine in the way.
        if ((_laneTimer -= dt) <= 0)
        {
            _laneTimer = 2 + (float)_random.NextDouble() * 4;
            _laneTarget = (float)(_random.NextDouble() * 2 - 1) * (track.HalfWidth - 4);
        }
        foreach (var mine in race.Mines)
        {
            var place = track.Locate(mine.X, mine.Z, self.Index);
            var ahead = track.Ahead(self.S, place.S);
            if (ahead <= 0 || ahead > 30)
                continue;
            var (mx, mz, mh, _) = track.At(place.S);
            var (ms, mc) = MathF.SinCos(mh);
            var side = (mine.X - mx) * mc + (mine.Z - mz) * ms;
            if (MathF.Abs(side - _laneTarget) < 3.5f)
                _laneTarget = side > 0 ? side - 5 : side + 5;
        }
        _laneTarget = Math.Clamp(_laneTarget, -(track.HalfWidth - 3), track.HalfWidth - 3);
        _lane += Math.Clamp(_laneTarget - _lane, -4 * dt, 4 * dt);

        // Where to go: a point ahead along the line, in the lane.
        var look = 7 + MathF.Abs(speed) * 0.45f;
        var (tx, tz, th, _) = track.At(self.S + look);
        var (ts, tc) = MathF.SinCos(th);
        tx += tc * _lane;
        tz += ts * _lane;
        var off = MathF.IEEERemainder(MathF.Atan2(tx - self.X, -(tz - self.Z)) - self.Heading, MathF.Tau);
        var keys = 0;
        if (off > SteerDeadZone)
            keys |= 4;
        else if (off < -SteerDeadZone)
            keys |= 8;

        // How fast the bend ahead may be taken: by how much the line turns over the braking distance.
        var reach = 8 + MathF.Max(0, speed) * 1.1f;
        var bend = 0f;
        for (var d = 6f; d <= reach; d += 6)
            bend = MathF.Max(bend, MathF.Abs(MathF.IEEERemainder(track.At(self.S + d).Heading - self.Heading, MathF.Tau)));
        var limit = bend > 1.4f ? 13f : bend > 1.0f ? 17f : bend > 0.7f ? 21f : bend > 0.4f ? 27f : float.MaxValue;
        if (MathF.Abs(off) > 0.6f)
            limit = MathF.Min(limit, 12);
        if (speed > limit + 3)
            keys |= 2;
        else if (speed < limit)
            keys |= 1;

        // Stuck against something: back out.
        if ((keys & 1) != 0 && self.Velocity < 1.5f)
        {
            if ((_stuck += dt) > 1.0f)
            {
                _stuck = 0;
                _backing = 0.8f;
                _backSteer = off > 0 ? -1 : 1;
            }
        }
        else
            _stuck = 0;

        return (byte)(keys | Weapons(self, race, dt));
    }

    private int Weapons(Racer self, CityRace race, float dt)
    {
        var keys = 0;
        _rocketWait -= dt;
        _mineWait -= dt;
        _burst -= dt;

        // The gun: something straight ahead and near. A person must be lined up longer first.
        Racer? target = null;
        var best = 45f;
        foreach (var other in race.Racers)
        {
            if (other == self || !other.Driving || other.Finished || other.Shield > 0)
                continue;
            var dx = other.X - self.X;
            var dz = other.Z - self.Z;
            var distance = MathF.Sqrt(dx * dx + dz * dz);
            var person = !other.IsBot && !other.Left;
            var cone = person ? 0.07f : 0.12f;
            if (distance >= best || distance < 0.1f)
                continue;
            if (MathF.Abs(MathF.IEEERemainder(MathF.Atan2(dx, -dz) - self.Heading, MathF.Tau)) > cone + 1.5f / distance)
                continue;
            target = other;
            best = distance;
        }
        if (target == null)
            _aimed = 0;
        else
        {
            _aimed += dt;
            var person = !target.IsBot && !target.Left;
            // Bursts: on for a while, then a pause (longer against people).
            if (_burst <= -(person ? 0.9f : 0.4f))
                _burst = person ? 0.6f : 1.0f;
            if (_aimed > (person ? 0.45f : 0.2f) && _burst > 0)
                keys |= CityRace.KeyGun;
        }

        if (_rocketWait <= 0 && self.Ammo[RaceRules.Rockets] > 0 && race.LockOn(self, 0.35f) is { } locked)
        {
            _rocketWait = (!locked.IsBot && !locked.Left ? 4f : 2.5f) + (float)_random.NextDouble() * 2;
            keys |= CityRace.KeyRocket;
        }

        if (_mineWait <= 0 && self.Ammo[RaceRules.Mines] > 0)
            foreach (var other in race.Racers)
            {
                if (other == self || !other.Driving)
                    continue;
                var dx = other.X - self.X;
                var dz = other.Z - self.Z;
                var distance = MathF.Sqrt(dx * dx + dz * dz);
                if (distance > 16 || distance < 3)
                    continue;
                // Behind: the opposite of where the car is heading.
                var off = MathF.Abs(MathF.IEEERemainder(MathF.Atan2(dx, -dz) - self.Heading - MathF.PI, MathF.Tau));
                if (off > 0.5f)
                    continue;
                _mineWait = 3 + (float)_random.NextDouble() * 3;
                keys |= CityRace.KeyMine;
                break;
            }
        return keys;
    }
}

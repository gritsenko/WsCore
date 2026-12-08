namespace WsServer.Games;

/// <summary>A car's pose: what the driving step moves.</summary>
public class CarBody
{
    /// <summary><c>Speed</c> is along the heading; <c>Slip</c> sideways, + to the car's right (a drift).</summary>
    public float X, Z, Heading, Speed, Slip;

    /// <summary>How fast the car really moves, sliding included.</summary>
    public float Velocity => MathF.Sqrt(Speed * Speed + Slip * Slip);
}

/// <summary>
/// The driving step shared with the page's prediction (Driving.ts stepCar): the two must
/// stay the same arithmetic, or a predicted car drifts from the real one.
/// </summary>
public static class CityPhysics
{
    /// <summary>Speed kept per step while sliding along an obstacle.</summary>
    public const float SlideKeep = 0.85f;
    /// <summary>A slide needs at least this share of the move along its axis; a head-on hit stops.</summary>
    public const float SlideShare = 0.2f;
    /// <summary>Impacts slower than this never damage (a slide loses at most 0.15 × 38 = 5.7).</summary>
    public const float HarmlessImpact = 6;
    public const int MaxDamagePerHit = 18;
    /// <summary>
    /// A hit is a glance while the speed into the obstacle is at most this share of the whole
    /// speed: the car is led along the obstacle instead of stopped.
    /// </summary>
    public const float GlanceShare = 0.45f;
    /// <summary>Speed kept per step while glancing off an obstacle.</summary>
    public const float GlanceKeep = 0.96f;
    /// <summary>How fast a glance turns the car along the obstacle, radians per second.</summary>
    public const float GlanceTurn = 2.5f;
    /// <summary>A glance hurts by only this share of the speed into the obstacle.</summary>
    public const float GlanceImpact = 0.5f;

    /// <summary>The fastest this car goes forward with that much damage (whole percent).</summary>
    public static float ForwardMax(CityCars cars, CityCar spec, int damage) =>
        damage >= 100 ? cars.WreckedSpeed : spec.MaxSpeed * (1 - cars.DamageSpeedLoss * (damage / 100f));

    /// <summary>
    /// Moves the car one step. <paramref name="depth"/> tells how deep a car at (x, z) would
    /// be in anything (≤ 0 = free). Returns the impact: 0 for a free move, the speed lost
    /// for a slide, the whole speed for a stop.
    /// </summary>
    public static float Step(CarBody car, int keys, float dt, CityCars cars, CityCar spec, int damage,
        Func<float, float, float> depth)
    {
        var forwardMax = ForwardMax(cars, spec, damage);
        var reverseMax = MathF.Min(spec.ReverseSpeed, forwardMax);
        var throttle = (keys & 1) - ((keys >> 1) & 1);
        var steer = ((keys >> 2) & 1) - ((keys >> 3) & 1);
        var handbrake = (keys & 16) != 0;
        var target = throttle > 0 ? forwardMax : throttle < 0 ? -reverseMax : 0f;
        var acceleration = throttle == 0 ? cars.Coast : spec.Acceleration;
        if (handbrake)
        {
            // The locked wheels scrub the whole motion, sideways included — the brake that also
            // swings the tail round, not a way to slide on for ever.
            var moving = car.Velocity;
            var scale = moving > 0 ? MathF.Max(0, moving - cars.Handbrake.Deceleration * dt) / moving : 0;
            car.Speed *= scale;
            car.Slip *= scale;
        }
        else
            car.Speed += Math.Clamp(target - car.Speed, -acceleration * dt, acceleration * dt);
        var grip = Math.Clamp(MathF.Abs(car.Speed) / 5, throttle == 0 ? 0 : 0.3f, 1);
        var turn = handbrake ? cars.Handbrake.Turn : spec.Turn;
        var turned = steer * turn * grip * MathF.Sign(car.Speed) * dt;
        if (turned != 0)
        {
            // The long body must not turn its nose or tail into something: such a turn is undone.
            var before = BodyDepth(depth, car.X, car.Z, car.Heading);
            var after = BodyDepth(depth, car.X, car.Z, car.Heading + turned);
            if (after > 0 && after > before + 0.0001f)
                turned = 0;
        }
        car.Heading = MathF.IEEERemainder(car.Heading + turned, MathF.Tau);
        // The body turns, the motion keeps its direction: what was ahead is now partly sideways.
        var (sin, cos) = MathF.SinCos(turned);
        (car.Speed, car.Slip) = (car.Speed * cos + car.Slip * sin, car.Slip * cos - car.Speed * sin);
        // The tyres take the sideways speed off: firmly while they hold, little once sliding
        // (a drift goes on while it is driven), least with the rear wheels locked.
        var hold = handbrake ? cars.Grip.Handbrake
            : MathF.Abs(car.Slip) > cars.Grip.Breakaway ? cars.Grip.Slide : cars.Grip.Hold;
        car.Slip -= Math.Clamp(car.Slip, -hold * dt, hold * dt);
        var v = car.Velocity;
        var (hs, hc) = MathF.SinCos(car.Heading);
        var dx = (hs * car.Speed + hc * car.Slip) * dt;
        var dz = (hs * car.Slip - hc * car.Speed) * dt;
        var travel = MathF.Sqrt(dx * dx + dz * dz);
        var x = car.X + dx;
        var z = car.Z + dz;
        // The body is a capsule along the car (BodyDepth): narrow at the sides, long ahead.
        var (bs, bc) = (hs, hc);
        float Depth(float px, float pz) => BodyDepth(depth, px, pz, bs, bc);
        var here = Depth(car.X, car.Z);
        bool Allowed(float nx, float nz)
        {
            var d = Depth(nx, nz);
            return d <= 0 || d < here - 0.0001f;
        }

        if (Allowed(x, z))
        {
            car.X = x;
            car.Z = z;
            return 0;
        }
        // Blocked: the obstacle's surface from the way its depth grows. Only the speed into it
        // is lost — the car goes on along the surface, round a post, along a wall. A shallow
        // glance also turns the car along it and keeps nearly all the speed; straight into
        // something, what is left along the surface is next to nothing (a stop).
        const float e = 0.05f;
        var nx = Depth(x + e, z) - Depth(x - e, z);
        var nz = Depth(x, z + e) - Depth(x, z - e);
        var nl = MathF.Sqrt(nx * nx + nz * nz);
        if (nl > 0 && travel > 0)
        {
            nx /= nl;
            nz /= nl;
            var into = (dx * nx + dz * nz) / travel;
            if (into > 0)
            {
                var tx = dx - nx * into * travel;
                var tz = dz - nz * into * travel;
                if (Allowed(car.X + tx, car.Z + tz))
                {
                    car.X += tx;
                    car.Z += tz;
                    var glance = into <= GlanceShare;
                    if (glance)
                    {
                        var way = MathF.Atan2(tx, -tz) + (car.Speed >= 0 ? 0 : MathF.PI);
                        var off = MathF.IEEERemainder(way - car.Heading, MathF.Tau);
                        car.Heading = MathF.IEEERemainder(
                            car.Heading + Math.Clamp(off, -GlanceTurn * dt, GlanceTurn * dt), MathF.Tau);
                    }
                    // What is left of the motion, in the car's (new) frame.
                    var keep = glance ? GlanceKeep : SlideKeep;
                    var (gs, gc) = MathF.SinCos(car.Heading);
                    var vx = tx / dt * keep;
                    var vz = tz / dt * keep;
                    car.Speed = vx * gs - vz * gc;
                    car.Slip = vx * gc + vz * gs;
                    return glance ? v * into * GlanceImpact : v * into * into;
                }
            }
        }
        if (MathF.Abs(dx) > SlideShare * travel && Allowed(x, car.Z))
        {
            car.X = x;
            car.Speed *= SlideKeep;
            car.Slip *= SlideKeep;
            return v * (1 - SlideKeep);
        }
        if (MathF.Abs(dz) > SlideShare * travel && Allowed(car.X, z))
        {
            car.Z = z;
            car.Speed *= SlideKeep;
            car.Slip *= SlideKeep;
            return v * (1 - SlideKeep);
        }
        car.Speed = 0;
        car.Slip = 0;
        return v;
    }

    /// <summary>The body's circles: this radius (about half the car's width)…</summary>
    public const float BodyRadius = 1.15f;
    /// <summary>…at the middle and this far ahead and behind it.</summary>
    public const float BodyReach = 1f;

    /// <summary>
    /// How deep the car's body — a capsule of three circles along it — would be in anything,
    /// from <paramref name="depth"/>, which measures a round car of <see cref="CityMap.CarRadius"/>
    /// at a point (≤ 0 = free). Every obstacle's depth falls by as much as the radius shrinks,
    /// so the same function serves.
    /// </summary>
    public static float BodyDepth(Func<float, float, float> depth, float x, float z, float heading)
    {
        var (s, c) = MathF.SinCos(heading);
        return BodyDepth(depth, x, z, s, c);
    }

    private static float BodyDepth(Func<float, float, float> depth, float x, float z, float sin, float cos)
    {
        var fx = sin * BodyReach;
        var fz = -cos * BodyReach;
        var deepest = MathF.Max(depth(x, z), MathF.Max(depth(x + fx, z + fz), depth(x - fx, z - fz)));
        return deepest - (CityMap.CarRadius - BodyRadius);
    }

    /// <summary>Whole percent of damage an impact adds to this car (server only — the page is told).</summary>
    public static int Damage(float impact, CityCar spec) =>
        Math.Min(MaxDamagePerHit, (int)MathF.Floor(MathF.Max(0, impact - HarmlessImpact) * 1.2f / spec.Durability));
}

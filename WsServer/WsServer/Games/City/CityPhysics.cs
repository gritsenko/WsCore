namespace WsServer.Games;

/// <summary>A car's pose: what the driving step moves.</summary>
public class CarBody
{
    public float X, Z, Heading, Speed;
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
            target = 0;
            acceleration = cars.Handbrake.Deceleration;
        }
        car.Speed += Math.Clamp(target - car.Speed, -acceleration * dt, acceleration * dt);
        var grip = Math.Clamp(MathF.Abs(car.Speed) / 5, throttle == 0 ? 0 : 0.3f, 1);
        var turn = handbrake ? cars.Handbrake.Turn : spec.Turn;
        car.Heading = MathF.IEEERemainder(
            car.Heading + steer * turn * grip * MathF.Sign(car.Speed) * dt, MathF.Tau);
        var v = MathF.Abs(car.Speed);
        var travel = car.Speed * dt;
        var x = car.X + MathF.Sin(car.Heading) * travel;
        var z = car.Z - MathF.Cos(car.Heading) * travel;
        // A move is refused only if it pushes further into something, so a car left touching
        // an obstacle can always back out. A refused move slides along the obstacle on one axis
        // (the boxes are axis-aligned) and loses speed; only a move refused on both axes stops
        // the car.
        var here = depth(car.X, car.Z);
        bool Allowed(float nx, float nz)
        {
            var d = depth(nx, nz);
            return d <= 0 || d < here - 0.0001f;
        }

        if (Allowed(x, z))
        {
            car.X = x;
            car.Z = z;
            return 0;
        }
        if (MathF.Abs(x - car.X) > SlideShare * MathF.Abs(travel) && Allowed(x, car.Z))
        {
            car.X = x;
            car.Speed *= SlideKeep;
            return v * (1 - SlideKeep);
        }
        if (MathF.Abs(z - car.Z) > SlideShare * MathF.Abs(travel) && Allowed(car.X, z))
        {
            car.Z = z;
            car.Speed *= SlideKeep;
            return v * (1 - SlideKeep);
        }
        car.Speed = 0;
        return v;
    }

    /// <summary>Whole percent of damage an impact adds to this car (server only — the page is told).</summary>
    public static int Damage(float impact, CityCar spec) =>
        Math.Min(MaxDamagePerHit, (int)MathF.Floor(MathF.Max(0, impact - HarmlessImpact) * 1.2f / spec.Durability));
}

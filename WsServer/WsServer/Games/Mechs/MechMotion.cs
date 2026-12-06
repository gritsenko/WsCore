namespace WsServer.Games.Mechs;

/// <summary>What the walking step moves (and what the page predicts for its own mech).</summary>
public class MechBody
{
    public float X, Z, Vx, Vz;
    /// <summary>Seconds the ability still runs (a dash moves the mech while this is &gt; 0).</summary>
    public float AbilityTime;
    public float AbilityCooldown;
    /// <summary>The dash's direction (unit).</summary>
    public float DashX, DashZ;
}

/// <summary>
/// The walking step shared with the page's prediction (mechs/Motion.ts stepMech): the two must
/// stay the same arithmetic, or a predicted mech drifts from the real one.
/// </summary>
public static class MechMotion
{
    /// <summary>
    /// One step: ability start (if pressed and ready), the dash or walking towards the stick's
    /// direction with limited acceleration, then out of obstacles. <paramref name="move"/> is the
    /// stick, each axis −1..1 (longer than 1 is shortened). Returns true when the ability started.
    /// </summary>
    public static bool Step(MechBody b, float moveX, float moveZ, bool ability, bool canAct, MechSpec spec, float dt,
        MechMap map)
    {
        var started = false;
        b.AbilityCooldown = MathF.Max(0, b.AbilityCooldown - dt);
        b.AbilityTime = MathF.Max(0, b.AbilityTime - dt);
        var len = MathF.Sqrt(moveX * moveX + moveZ * moveZ);
        if (len > 1)
        {
            moveX /= len;
            moveZ /= len;
            len = 1;
        }
        if (!canAct)
        {
            moveX = moveZ = 0;
            len = 0;
        }

        if (ability && canAct && b.AbilityCooldown <= 0 && b.AbilityTime <= 0)
        {
            if (spec.Ability.Kind == "dash")
            {
                // Where the stick points, else where the mech walks; standing still there is nowhere to go.
                float dx = moveX, dz = moveZ, dl = len;
                if (dl < 0.2f)
                {
                    dx = b.Vx;
                    dz = b.Vz;
                    dl = MathF.Sqrt(dx * dx + dz * dz);
                }
                if (dl > 0.2f)
                {
                    b.DashX = dx / dl;
                    b.DashZ = dz / dl;
                    started = true;
                }
            }
            else
                started = true;
            if (started)
            {
                b.AbilityTime = spec.Ability.Duration;
                b.AbilityCooldown = spec.Ability.Cooldown;
            }
        }

        if (spec.Ability.Kind == "dash" && b.AbilityTime > 0)
        {
            var speed = spec.Ability.Power / spec.Ability.Duration;
            b.Vx = b.DashX * speed;
            b.Vz = b.DashZ * speed;
        }
        else
        {
            var tx = moveX * spec.Speed;
            var tz = moveZ * spec.Speed;
            var ex = tx - b.Vx;
            var ez = tz - b.Vz;
            var e = MathF.Sqrt(ex * ex + ez * ez);
            var max = spec.Acceleration * dt;
            if (e > max)
            {
                ex *= max / e;
                ez *= max / e;
            }
            b.Vx += ex;
            b.Vz += ez;
        }

        var x = b.X + b.Vx * dt;
        var z = b.Z + b.Vz * dt;
        var wantX = x;
        var wantZ = z;
        map.Resolve(ref x, ref z, spec.Radius);
        if (x != wantX || z != wantZ)
        {
            // Walking into something: keep only what the mech really moved.
            b.Vx = (x - b.X) / dt;
            b.Vz = (z - b.Z) / dt;
        }
        b.X = x;
        b.Z = z;
        return started;
    }
}

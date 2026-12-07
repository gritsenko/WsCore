namespace WsServer.Sessions;

/// <summary>
/// An escalating cooldown for one kind of profile change (the name, the avatar). The first
/// change of a streak is free and starts a wait of <c>base</c>; every change made after
/// that wait (while the streak lasts) doubles it — 5 min, 10, 20 … up to <c>max</c>. A
/// streak ends once a wait has run out and as long again has passed with no change: the
/// next change is free again and the wait starts over from <c>base</c>.
/// Pure: the caller passes the time (a monotonic clock, ms). Tick thread only.
/// </summary>
public sealed class ChangeCooldown
{
    private int _streak;
    private long _allowedAtMs;
    private long _resetAtMs;

    /// <summary>The wait after the <paramref name="streak"/>-th change of a streak (1-based).</summary>
    public static long DelayMs(int streak, long baseMs, long maxMs)
    {
        if (baseMs <= 0 || streak <= 0)
            return 0;
        var delay = baseMs;
        for (var i = 1; i < streak && delay < maxMs; i++)
            delay *= 2;
        return Math.Min(delay, Math.Max(baseMs, maxMs));
    }

    /// <summary>How long until a change is allowed (0 = now).</summary>
    public long WaitMs(long nowMs) => Math.Max(0, _allowedAtMs - nowMs);

    /// <summary>The wait a change made at <paramref name="nowMs"/> would start.</summary>
    public long NextDelayMs(long nowMs, long baseMs, long maxMs)
        => DelayMs(nowMs >= _resetAtMs ? 1 : _streak + 1, baseMs, maxMs);

    /// <summary>When the streak ends (from then on the next wait is the base one again), as ms from now.</summary>
    public long ResetInMs(long nowMs) => Math.Max(0, _resetAtMs - nowMs);

    /// <summary>
    /// True (and the next wait starts) if a change may be made now; false while waiting.
    /// A base of 0 or less turns the cooldown off.
    /// </summary>
    public bool TryUse(long nowMs, long baseMs, long maxMs)
    {
        if (baseMs <= 0)
            return true;
        if (nowMs < _allowedAtMs)
            return false;
        if (nowMs >= _resetAtMs)
            _streak = 0;
        _streak++;
        var delay = DelayMs(_streak, baseMs, maxMs);
        _allowedAtMs = nowMs + delay;
        _resetAtMs = _allowedAtMs + delay;
        return true;
    }
}

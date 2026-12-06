using System.Text.Json;

namespace WsServer.Games.Mechs;

public sealed record MechWeapon(
    string Kind, string Name, float Interval, int Count, float BurstInterval, int Damage, float Speed,
    float Range, float Spread, float Splash, float Barrels);

/// <summary>`power`: dash distance, shield radius, or the share of hp a repair gives back.</summary>
public sealed record MechAbility(string Kind, string Name, float Cooldown, float Duration, float Power);

/// <summary>One mech of Mechs.json (the page imports the same file).</summary>
public sealed record MechSpec(
    byte Id, string Name, string Role, int Hp, float Speed, float Acceleration, float Radius,
    float TorsoTurn, float LegTurn, MechWeapon Weapon, MechAbility Ability);

/// <summary>The mechs and the match rules, read once from the embedded Mechs.json.</summary>
public sealed record MechRules(
    float RespawnSeconds, float SpawnProtectionSeconds, float MatchSeconds, float ResultsSeconds,
    float KitHealShare, float KitRespawnSeconds, float KitRadius, MechSpec[] Mechs)
{
    public static readonly MechRules Default = Load<MechRules>("mechs-mechs.json", rules =>
    {
        for (var i = 0; i < rules.Mechs.Length; i++)
            if (rules.Mechs[i].Id != i)
                throw new InvalidDataException($"Mechs.json: mech #{i} has id {rules.Mechs[i].Id}");
    });

    public int Count => Mechs.Length;
    public MechSpec this[int id] => Mechs[id];

    internal static T Load<T>(string resource, Action<T>? check = null)
    {
        using var stream = typeof(MechRules).Assembly.GetManifestResourceStream(resource)!;
        var value = JsonSerializer.Deserialize<T>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        check?.Invoke(value);
        return value;
    }
}

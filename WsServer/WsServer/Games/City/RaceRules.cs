using System.Text.Json;

namespace WsServer.Games;

/// <summary>One weapon of the stadium's races (a row of Race.json's <c>weapons</c>).</summary>
/// <param name="Interval">Seconds between two shots (or mines).</param>
/// <param name="Free">Rounds every racer gets for a race without buying.</param>
/// <param name="Max">The most a racer can carry (and keep in store).</param>
/// <param name="Pack">Rounds in one pack bought, for <paramref name="PackPrice"/>.</param>
public sealed record RaceWeapon(
    byte Id, string Name, int Price, float Interval, float Speed, float Range, float Damage, float Splash,
    int Free, int Max, int Pack, int PackPrice, float Homing = 0, float Trigger = 0, float Arm = 0, float Life = 0);

public sealed record RaceArmor(byte Level, int Price, float Hp);

/// <summary>What the bonuses on the track give.</summary>
public sealed record RaceBonusRules(
    float Respawn, float Radius, float Repair, int Gun, int Rockets, int Mines,
    float NitroSeconds, float NitroSpeed, float NitroAcceleration, float ShieldSeconds);

public sealed record RaceBotRules(float[] Speed, float DamageToHumans, string[] Names);

/// <summary>The stadium's race rules, read once from the embedded Race.json (the page imports it too).</summary>
public sealed record RaceRules(
    int Laps, int Capacity, float GatherSeconds, float CountdownSeconds, float FinishGraceSeconds,
    float MaxSeconds, float ResultsSeconds, float Hp, RaceArmor[] Armor, float WallDamage,
    float RespawnSeconds, float ShieldAfterRespawn, RaceWeapon[] Weapons, RaceBonusRules Bonus,
    int[] Rewards, int KillReward, RaceBotRules Bots)
{
    public const byte Gun = 0, Rockets = 1, Mines = 2;

    public static readonly RaceRules Default = Load();

    /// <summary>The reward for finishing at this place (0-based); past the table, its last row.</summary>
    public int Reward(int place) => Rewards.Length == 0 ? 0 : Rewards[Math.Clamp(place, 0, Rewards.Length - 1)];

    /// <summary>A racer's full health with this armour (a sturdier car a little more: by the root of its durability).</summary>
    public float MaxHp(int armor, float durability) =>
        (Hp + Armor[Math.Clamp(armor, 0, Armor.Length - 1)].Hp) * MathF.Sqrt(durability);

    private static RaceRules Load()
    {
        using var stream = typeof(RaceRules).Assembly.GetManifestResourceStream("city-race.json")!;
        var rules = JsonSerializer.Deserialize<RaceRules>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        for (var i = 0; i < rules.Weapons.Length; i++)
            if (rules.Weapons[i].Id != i)
                throw new InvalidDataException($"Race.json: weapon #{i} has id {rules.Weapons[i].Id}");
        for (var i = 0; i < rules.Armor.Length; i++)
            if (rules.Armor[i].Level != i)
                throw new InvalidDataException($"Race.json: armour #{i} has level {rules.Armor[i].Level}");
        return rules;
    }
}

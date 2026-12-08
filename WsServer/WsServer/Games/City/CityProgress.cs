using WsServer.Persistence;

namespace WsServer.Games;

/// <summary>
/// One player's Voxel City progress, shared by every connection of the same player (one key
/// on one device; see <see cref="CityProgress"/>).
/// </summary>
public sealed class CityProfile
{
    /// <summary>The live channel's player (empty = not kept: tests).</summary>
    public string Player = string.Empty;
    public int Money;
    /// <summary>Bit per car owned; the taxi (bit 0) always is.</summary>
    public byte Owned = 1;
    public byte Selected;
    /// <summary>Whole percent per car.</summary>
    public readonly byte[] Damage = new byte[CityCars.Default.Count];
    public int Deliveries;
    public long Earned;
    /// <summary>The stadium: bit per weapon owned (the gun, bit 0, always is).</summary>
    public byte Weapons = 1;
    /// <summary>The stadium: the armour level bought (0 = none).</summary>
    public byte Armor;
    /// <summary>The stadium: rounds in store per weapon (bought, or left over from a race beyond the free ones).</summary>
    public readonly int[] Ammo = new int[3];
    public int Races;
    public int RaceWins;
    /// <summary>Deliveries in a row without a damaging hit (not stored: a session's luck).</summary>
    public int Streak;
    /// <summary>Bumped by every change of what is stored; the driving loop saves and re-sends on it.</summary>
    public int Revision;
    internal int SavedRevision;
    /// <summary>It has a row in the database.</summary>
    internal bool Stored;

    public bool Owns(int car) => (Owned & (1 << car)) != 0;
    public bool HasWeapon(int weapon) => (Weapons & (1 << weapon)) != 0;
    public bool IsEmpty => Money == 0 && Owned == 1 && Deliveries == 0 && Damage.All(d => d == 0)
        && Weapons == 1 && Armor == 0 && Ammo.All(a => a == 0) && Races == 0;
}

/// <summary>
/// The stored progress of Voxel City players — by the live channel's player (the hash of the key
/// the game keeps on its device), in memory, written behind through the chat storage. A
/// player's first row is written only once there is something to keep.
/// </summary>
public sealed class CityProgress
{
    private readonly IChatStorage _storage;
    private readonly Dictionary<string, CityProfile> _byPlayer = new(StringComparer.Ordinal);

    public CityProgress(IChatStorage storage, StorageSnapshot snapshot)
    {
        _storage = storage;
        var cars = CityCars.Default.Count;
        foreach (var row in snapshot.CityPlayers)
        {
            var profile = new CityProfile
            {
                Player = row.Player,
                Money = Math.Max(0, row.Money),
                Owned = (byte)((row.Owned & ((1 << cars) - 1)) | 1),
                Deliveries = row.Deliveries,
                Earned = row.Earned,
                Weapons = (byte)(row.Weapons | 1),
                Armor = (byte)Math.Clamp((int)row.Armor, 0, RaceRules.Default.Armor.Length - 1),
                Races = row.Races,
                RaceWins = row.RaceWins,
            };
            int[] ammo = [row.GunAmmo, row.Rockets, row.Mines];
            for (var i = 0; i < Math.Min(profile.Ammo.Length, RaceRules.Default.Weapons.Length); i++)
                profile.Ammo[i] = Math.Clamp(ammo[i], 0, RaceRules.Default.Weapons[i].Max);
            profile.Selected = row.Selected < cars && profile.Owns(row.Selected) ? row.Selected : (byte)0;
            byte[] damage = [row.Damage0, row.Damage1, row.Damage2];
            for (var i = 0; i < Math.Min(cars, damage.Length); i++)
                profile.Damage[i] = Math.Min((byte)100, damage[i]);
            profile.Stored = true;
            _byPlayer[row.Player] = profile;
        }
    }

    /// <summary>Players known (tests).</summary>
    public int Count => _byPlayer.Count;

    /// <summary>
    /// There is exactly one object per player, and whoever drives as that player holds it: it
    /// is created here and never replaced.
    /// </summary>
    public CityProfile Of(string player)
    {
        if (!_byPlayer.TryGetValue(player, out var profile))
            _byPlayer[player] = profile = new CityProfile { Player = player };
        return profile;
    }

    /// <summary>Drops a player who has nothing kept (a visitor who leaves without earning).</summary>
    public void Forget(string player)
    {
        if (_byPlayer.TryGetValue(player, out var profile) && !profile.Stored && profile.IsEmpty)
            _byPlayer.Remove(player);
    }

    /// <summary>Queues the profile for the database (nothing for a player with nothing yet).</summary>
    public void Save(CityProfile p)
    {
        if (p.Player.Length == 0 || (!p.Stored && p.IsEmpty))
            return;
        p.Stored = true;
        _storage.SaveCityPlayer(new StoredCityPlayer(p.Player, p.Money, p.Owned, p.Selected,
            p.Damage[0], p.Damage.Length > 1 ? p.Damage[1] : (byte)0, p.Damage.Length > 2 ? p.Damage[2] : (byte)0,
            p.Deliveries, p.Earned)
        {
            Weapons = p.Weapons,
            Armor = p.Armor,
            GunAmmo = p.Ammo[0],
            Rockets = p.Ammo[1],
            Mines = p.Ammo[2],
            Races = p.Races,
            RaceWins = p.RaceWins,
        });
    }
}

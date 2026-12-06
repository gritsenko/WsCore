using WsServer.Persistence;
using WsServer.Sessions;

namespace WsServer.Games;

/// <summary>
/// One player's Voxel City progress. Shared by every connection of the same user; an
/// anonymous connection has one of its own (<see cref="UserId"/> 0) that lives while it drives.
/// </summary>
public sealed class CityProfile
{
    public uint UserId;
    public int Money;
    /// <summary>Bit per car owned; the taxi (bit 0) always is.</summary>
    public byte Owned = 1;
    public byte Selected;
    /// <summary>Whole percent per car.</summary>
    public readonly byte[] Damage = new byte[CityCars.Default.Count];
    public int Deliveries;
    public long Earned;
    /// <summary>Deliveries in a row without a damaging hit (not stored: a session's luck).</summary>
    public int Streak;
    /// <summary>Bumped by every change of what is stored; the driving loop saves and re-sends on it.</summary>
    public int Revision;
    internal int SavedRevision;

    public bool Owns(int car) => (Owned & (1 << car)) != 0;
    public bool IsEmpty => Money == 0 && Owned == 1 && Deliveries == 0 && Damage.All(d => d == 0);
}

/// <summary>The stored progress of identified users (in memory; written behind through the chat storage).</summary>
public sealed class CityProgress
{
    private readonly IChatStorage _storage;
    private readonly Dictionary<uint, CityProfile> _byUser = new();

    public CityProgress(IChatStorage storage, StorageSnapshot snapshot, UserDirectory users)
    {
        _storage = storage;
        // A forgotten guest: the row is deleted with the user, the copy here must not write it back.
        users.Removed += id => _byUser.Remove(id);
        var cars = CityCars.Default.Count;
        foreach (var row in snapshot.CityPlayers)
        {
            var profile = new CityProfile
            {
                UserId = row.UserId,
                Money = Math.Max(0, row.Money),
                Owned = (byte)((row.Owned & ((1 << cars) - 1)) | 1),
                Deliveries = row.Deliveries,
                Earned = row.Earned,
            };
            profile.Selected = row.Selected < cars && profile.Owns(row.Selected) ? row.Selected : (byte)0;
            byte[] damage = [row.Damage0, row.Damage1, row.Damage2];
            for (var i = 0; i < Math.Min(cars, damage.Length); i++)
                profile.Damage[i] = Math.Min((byte)100, damage[i]);
            _byUser[row.UserId] = profile;
        }
    }

    /// <summary>
    /// There is exactly one object per user, and whoever drives as that user holds it: it is
    /// created here and never replaced.
    /// </summary>
    public CityProfile Of(uint userId)
    {
        if (!_byUser.TryGetValue(userId, out var profile))
            _byUser[userId] = profile = new CityProfile { UserId = userId };
        return profile;
    }

    /// <summary>
    /// An anonymous driver entered as this user: what they earned is added to the user's
    /// progress (cars bought come with their damage; a car both have keeps the user's).
    /// </summary>
    public CityProfile Merge(uint userId, CityProfile anonymous)
    {
        var profile = Of(userId);
        if (anonymous.IsEmpty || ReferenceEquals(anonymous, profile))
            return profile;
        for (var car = 0; car < profile.Damage.Length; car++)
            if (anonymous.Owns(car) && !profile.Owns(car))
                profile.Damage[car] = anonymous.Damage[car];
        profile.Owned |= anonymous.Owned;
        profile.Money += anonymous.Money;
        profile.Earned += anonymous.Earned;
        profile.Deliveries += anonymous.Deliveries;
        profile.Revision++;
        return profile;
    }

    public void Save(CityProfile p)
    {
        if (p.UserId == 0)
            return;
        _storage.SaveCityPlayer(new StoredCityPlayer(p.UserId, p.Money, p.Owned, p.Selected,
            p.Damage[0], p.Damage.Length > 1 ? p.Damage[1] : (byte)0, p.Damage.Length > 2 ? p.Damage[2] : (byte)0,
            p.Deliveries, p.Earned));
    }
}

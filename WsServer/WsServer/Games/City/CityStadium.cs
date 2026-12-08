namespace WsServer.Games;

/// <summary>
/// The stadium: the race now gathering (players who come before its start race together; the
/// grid is filled with bots) and the races under way, plus the shop. Knows nothing about
/// sockets — <see cref="CitySession"/> moves the cars in and out of the city. Tick thread only.
/// </summary>
public sealed class CityStadium(int seed, RaceRules? rules = null, RaceTrack? track = null, CityCars? cars = null)
{
    private readonly RaceRules _rules = rules ?? RaceRules.Default;
    private readonly Random _random = new(seed);
    private readonly List<CityRace> _races = new();
    private readonly Dictionary<uint, CityRace> _byPlayer = new();
    private readonly List<uint> _released = new();
    private CityRace? _gathering;
    private int _nextId = 1;

    public RaceRules Rules => _rules;
    public IReadOnlyList<CityRace> Races => _races;
    /// <summary>The race a new player would join (null: the next one comes into being with them).</summary>
    public CityRace? Gathering => _gathering is { Phase: RacePhase.Gathering } ? _gathering : null;

    /// <summary>A one-off for a player in a race: the connection, kind, amount, argument.</summary>
    public Action<uint, byte, int, byte>? Notice;

    public CityRace? RaceOf(uint connection) => _byPlayer.GetValueOrDefault(connection);

    /// <summary>Into the race gathering now (a new one if none is); null if the player cannot be taken.</summary>
    public CityRace? Enter(uint connection, string name, CityProfile profile, byte color)
    {
        if (_byPlayer.ContainsKey(connection))
            return null;
        if (Gathering == null)
        {
            _gathering = new CityRace(_nextId++, _random.Next(), _rules, track, cars)
            {
                Notice = (racer, kind, amount, arg) =>
                {
                    if (!racer.IsBot && !racer.Left)
                        Notice?.Invoke(racer.Id, kind, amount, arg);
                },
            };
            _races.Add(_gathering);
        }
        var race = _gathering!;
        if (!race.Join(connection, name, profile, color))
            return null;
        _byPlayer[connection] = race;
        return race;
    }

    /// <summary>Out of the lobby / the race (a bot drives a running car on).</summary>
    public bool Leave(uint connection)
    {
        if (!_byPlayer.Remove(connection, out var race))
            return false;
        race.Leave(connection);
        return true;
    }

    public bool Rekey(uint from, uint to)
    {
        if (!_byPlayer.TryGetValue(from, out var race) || _byPlayer.ContainsKey(to) || !race.Rekey(from, to))
            return false;
        _byPlayer.Remove(from);
        _byPlayer[to] = race;
        return true;
    }

    /// <summary>
    /// Steps every race. Returns the connections whose race is over (their cars go back to the
    /// city); the list is reused by the next call.
    /// </summary>
    public IReadOnlyList<uint> Tick(float dt)
    {
        _released.Clear();
        for (var i = _races.Count - 1; i >= 0; i--)
        {
            var race = _races[i];
            race.Tick(dt);
            if (race.Phase != RacePhase.Over)
                continue;
            _races.RemoveAt(i);
            if (_gathering == race)
                _gathering = null;
            foreach (var racer in race.Racers)
                if (!racer.IsBot && !racer.Left && _byPlayer.Remove(racer.Id))
                    _released.Add(racer.Id);
        }
        return _released;
    }

    /// <summary>
    /// A purchase for the races: a weapon, the next armour level, or a pack of ammo. Returns the
    /// notice to tell (kind, amount, arg); the profile is changed only when it succeeds.
    /// </summary>
    public (byte Kind, int Amount, byte Arg) Buy(CityProfile profile, byte action, byte arg)
    {
        var weapons = _rules.Weapons;
        switch (action)
        {
            case CityAction.BuyWeapon when arg < weapons.Length && !profile.HasWeapon(arg):
            {
                var price = weapons[arg].Price;
                if (profile.Money < price)
                    return (CityNotice.NotEnoughMoney, price, 0);
                profile.Money -= price;
                profile.Weapons |= (byte)(1 << arg);
                // A new weapon comes with one pack.
                profile.Ammo[arg] = Math.Min(weapons[arg].Max, profile.Ammo[arg] + weapons[arg].Pack);
                profile.Revision++;
                return (CityNotice.WeaponBought, price, arg);
            }
            case CityAction.BuyArmor when arg == profile.Armor + 1 && arg < _rules.Armor.Length:
            {
                var price = _rules.Armor[arg].Price;
                if (profile.Money < price)
                    return (CityNotice.NotEnoughMoney, price, 0);
                profile.Money -= price;
                profile.Armor = arg;
                profile.Revision++;
                return (CityNotice.ArmorBought, price, arg);
            }
            case CityAction.BuyAmmo when arg < weapons.Length && profile.HasWeapon(arg):
            {
                var weapon = weapons[arg];
                if (profile.Ammo[arg] + weapon.Free >= weapon.Max)
                    return (CityNotice.AmmoFull, 0, arg);
                if (profile.Money < weapon.PackPrice)
                    return (CityNotice.NotEnoughMoney, weapon.PackPrice, 0);
                profile.Money -= weapon.PackPrice;
                profile.Ammo[arg] = Math.Min(weapon.Max - weapon.Free, profile.Ammo[arg] + weapon.Pack);
                profile.Revision++;
                return (CityNotice.AmmoBought, weapon.PackPrice, arg);
            }
        }
        return (0, 0, 0);
    }
}

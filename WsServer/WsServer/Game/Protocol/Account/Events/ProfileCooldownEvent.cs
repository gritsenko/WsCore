using MemoryPack;
using WsServer.Abstract.Messages;

namespace Game.ServerLogic.Account.Events;

/// <summary>
/// Where the user's rename / avatar-change cooldowns stand (see Sessions/ChangeCooldown),
/// so the profile dialog can say when the next change is possible and what wait it will
/// start. Sent to every connection of the user after the identify and after every change
/// or refused change. All times are seconds from when it was sent.
/// </summary>
[GenerateTypeScript]
[MemoryPackable]
public partial class ProfileCooldownEvent : IServerEvent
{
    public static byte TypeId => 113;

    // The wait a change starts once a streak has ended (0 = no limit).
    public double BaseSeconds;
    // Until a rename is allowed (0 = now).
    public double NameWaitSeconds;
    // The wait a rename made now would start.
    public double NameNextSeconds;
    // Until the rename streak ends (after that the next wait is BaseSeconds again).
    public double NameResetSeconds;
    public double AvatarWaitSeconds;
    public double AvatarNextSeconds;
    public double AvatarResetSeconds;
}

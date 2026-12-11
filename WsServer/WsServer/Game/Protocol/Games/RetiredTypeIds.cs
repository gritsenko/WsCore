namespace Game.ServerLogic.Games;

// Retired message ids — never reuse them (an old page or game still sending one must not be
// taken for something else):
//   request 8  GameInputRequest  — a portal game's bytes relayed by the page (the old live bridge)
//   event   9  GameFrameEvent    — its latest state relayed down
//   event  10  GameDataEvent     — its reliable data relayed down
//   request 160 CityDriveRequest, 161 CityActionRequest — Voxel City's keys and garage over the page
//         (Voxel City has since moved to its own server — the roadlancer repo)
//   event 160 CitySnapshotEvent, 161 CityTimedSnapshotEvent, 162 CityFrameEvent,
//         163 CityProfileEvent, 164 CityNoticeEvent — Voxel City's state relayed to its iframe
// Games now connect to their module themselves: /live/{slug} (WsServer.Games.Live.LiveSocket;
// Voxel Mechs: Games/Mechs/MechWire).

namespace Game.ServerLogic.Games;

// Retired message ids — never reuse them (an old page or game still sending one must not be
// taken for something else):
//   request 8  GameInputRequest  — a portal game's bytes relayed by the page (the old live bridge)
//   event   9  GameFrameEvent    — its latest state relayed down
//   event  10  GameDataEvent     — its reliable data relayed down
// Games now connect to their module themselves: /live/{slug} (WsServer.Games.Live.LiveSocket).

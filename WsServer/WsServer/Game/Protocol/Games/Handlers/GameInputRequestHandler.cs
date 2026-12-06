using Game.ServerLogic.Games.Requests;
using WsServer.Abstract.Messages;
using WsServer.Games.Live;

namespace Game.ServerLogic.Games.Handlers;

public sealed class GameInputRequestHandler(LiveGames live) : RequestHandlerBase<GameInputRequest>
{
    protected override void Handle(uint clientId, GameInputRequest request)
        => live.Input(clientId, request.GameId, request.Data);
}

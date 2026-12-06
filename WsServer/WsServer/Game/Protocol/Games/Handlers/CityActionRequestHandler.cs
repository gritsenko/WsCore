using Game.ServerLogic.Games.Requests;
using WsServer.Abstract.Messages;
using WsServer.Games;

namespace Game.ServerLogic.Games.Handlers;

public sealed class CityActionRequestHandler(CityDriving city) : RequestHandlerBase<CityActionRequest>
{
    protected override void Handle(uint clientId, CityActionRequest request)
        => city.Act(clientId, request.GameId, request.Action, request.Arg);
}

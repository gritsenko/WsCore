using Game.ServerLogic.Games.Requests;
using WsServer.Abstract.Messages;
using WsServer.Games;

namespace Game.ServerLogic.Games.Handlers;

public sealed class CityDriveRequestHandler(CityDriving city) : RequestHandlerBase<CityDriveRequest>
{
    protected override void Handle(uint clientId, CityDriveRequest request)
        => city.Drive(clientId, request.GameId, request.Keys);
}

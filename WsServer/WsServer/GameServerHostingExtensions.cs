using Game.Core;
using Game.ServerLogic.Chat.Events;
using Microsoft.Extensions.Options;
using WsServer.Abstract;
using WsServer.Chat;
using WsServer.Games;
using WsServer.Moderation;
using Microsoft.Extensions.DependencyInjection.Extensions;
using WsServer.Persistence;
using WsServer.Push;
using WsServer.Rooms;
using WsServer.ServerInfo;
using WsServer.Sessions;
using WsServer.Voice;

namespace WsServer;

/// <summary>
/// The one place the game server is wired up, shared by every host (WsServer, LoadTest,
/// TestClient, the integration-test fixture) so they can't drift apart.
/// </summary>
public static class GameServerHostingExtensions
{
    /// <summary>
    /// Registers the game server and its dependencies. <see cref="GameServer"/> is a single
    /// singleton exposed both as <see cref="IGameServer"/> and as a hosted service, so the
    /// tick loop starts with the host (not lazily on first use) and is stopped — connections
    /// closed, loop exited, rooms dropped — by the host's graceful shutdown.
    /// </summary>
    /// <param name="configuration">Optional "GameServer" section to bind; defaults otherwise.</param>
    /// <param name="configure">Optional overrides applied after binding (tests, load test).</param>
    public static IServiceCollection AddGameServer(
        this IServiceCollection services,
        IConfiguration? configuration = null,
        Action<GameServerOptions>? configure = null)
    {
        var options = services.AddOptions<GameServerOptions>();
        if (configuration != null)
            options.Bind(configuration);
        if (configure != null)
            options.Configure(configure);
        services.AddSingleton(sp => sp.GetRequiredService<IOptions<GameServerOptions>>().Value);

        services.AddSingleton<IServerLogicProvider, ReflectionServerLogicProvider>(sp =>
            // pass the Game.ServerLogic assembly for discovering messages and handlers
            new ReflectionServerLogicProvider(typeof(ChatMessageEvent).Assembly, new ClientRequestHandlerFactory(sp)));
        services.AddSingleton<IClientConnectionManager, ConnectionManager>();
        services.AddSingleton<IMessageSerializer, MessageSerializer>();
        services.AddSingleton<RoomManager>();
        services.AddSingleton<IGameMessenger>(sp => new GameMessenger(
            sp.GetRequiredService<IClientConnectionManager>(),
            sp.GetRequiredService<IMessageSerializer>(),
            sp.GetRequiredService<RoomManager>()));
        services.AddSingleton<ServerInfoProvider>();

        // Chat history + known users. Storage is opened (and read) once, on first use at
        // startup; the snapshot seeds both the history window and the user directory.
        services.AddSingleton<IChatStorage>(sp => ChatStorageFactory.Create(
            sp.GetRequiredService<GameServerOptions>(),
            sp.GetRequiredService<ILoggerFactory>().CreateLogger("WsServer.Persistence.ChatStorage")));
        services.AddSingleton(sp => sp.GetRequiredService<IChatStorage>()
            .Load(Math.Max(sp.GetRequiredService<GameServerOptions>().ChatHistoryPageSize,
                sp.GetRequiredService<GameServerOptions>().ChatHistoryCacheSize)));
        services.AddSingleton<ChatHistoryService>();
        services.AddSingleton<UserDirectory>();
        services.AddSingleton<ChannelPermissions>();
        services.AddSingleton<ModerationService>();

        // Web Push. The sender is replaceable (tests register a recording one before this).
        // One long-lived client; pooled connections are recycled so DNS changes of the push
        // services are picked up.
        services.TryAddSingleton<IPushSender>(sp => new WebPushSender(
            new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) })
            {
                Timeout = TimeSpan.FromSeconds(15),
            },
            sp.GetRequiredService<GameServerOptions>(),
            sp.GetRequiredService<ILogger<WebPushSender>>()));
        services.AddSingleton<PushService>();

        services.AddSingleton<GameModel>();
        services.AddSingleton<SessionManager>();
        services.AddSingleton<VoiceService>();
        services.AddSingleton<ApiTokens>();
        services.AddSingleton<GameCatalog>();
        services.AddSingleton<GameAnalytics>();
        services.AddSingleton<CityProgress>();
        services.AddSingleton<WsServer.Games.Live.LiveGames>();
        services.AddSingleton<WsServer.Games.Live.ILiveGame, WsServer.Games.Mechs.MechsGame>();
        services.AddSingleton<WsServer.Games.Live.ILiveGame, CityGame>();
        services.AddSingleton<Leaderboards>();
        services.AddSingleton<LeaderboardRequests>();

        // The agent's MCP tools (/agent/mcp): stateless Streamable HTTP, a personal token.
        services.AddSingleton<UploadSessions>();
        services.AddHttpContextAccessor();
        services.AddMcpServer()
            .WithHttpTransport(o => o.Stateless = true)
            // Cyrillic as itself, not \uXXXX (half the tokens for an agent reading Russian titles).
            .WithTools<AgentTools>(new System.Text.Json.JsonSerializerOptions(ModelContextProtocol.McpJsonUtilities.DefaultOptions)
            {
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
            });
        services.AddSingleton<GameServer>();
        services.AddSingleton<IGameServer>(sp => sp.GetRequiredService<GameServer>());
        services.AddHostedService(sp => sp.GetRequiredService<GameServer>());

        // The TOX client may call /api/… from its own origin (in dev the page is :5001, the
        // server :5000): the portal origins only, no cookies involved (auth is a header).
        services.AddCors();
        services.AddOptions<Microsoft.AspNetCore.Cors.Infrastructure.CorsOptions>()
            .Configure<GameServerOptions>((cors, game) => cors.AddDefaultPolicy(policy =>
                policy.WithOrigins(game.PortalOrigins).AllowAnyHeader().AllowAnyMethod()));

        services.AddTransient<WebSocketHandlerFactory>();
        return services;
    }

    /// <summary>
    /// Reads <c>X-Forwarded-For</c> / <c>-Proto</c> from the proxies in
    /// <see cref="GameServerOptions.KnownProxies"/> only (HAProxy), so per-IP limits see the
    /// client. Call first in the pipeline. Nothing is trusted when the list is empty.
    /// </summary>
    public static WebApplication UseKnownProxies(this WebApplication app)
    {
        var proxies = app.Services.GetRequiredService<GameServerOptions>().KnownProxies;
        if (proxies.Length == 0)
            return app;
        var forwarded = new Microsoft.AspNetCore.Builder.ForwardedHeadersOptions
        {
            ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor |
                Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto,
        };
        forwarded.KnownProxies.Clear();
        forwarded.KnownIPNetworks.Clear();
        foreach (var proxy in proxies)
            forwarded.KnownProxies.Add(System.Net.IPAddress.Parse(proxy));
        app.UseForwardedHeaders(forwarded);
        return app;
    }

    /// <summary>
    /// Adds the WebSocket middleware (with keep-alive pings so half-open connections are
    /// detected and dropped) and maps the /ws, /health and /info endpoints.
    /// </summary>
    public static WebApplication UseGameServer(this WebApplication app, string wsPath = "/ws")
    {
        var options = app.Services.GetRequiredService<GameServerOptions>();
        app.UseWebSockets(CreateWebSocketOptions(options));
        app.UseCors();
        app.UseAgentAuth(); // /agent/mcp needs a personal token
        app.Map(wsPath, WebSocketHandler.HandleWebSocket);
        // A game's own socket to its server module, wherever the game is hosted (Games/Live).
        app.MapGet("/live/{slug}", WsServer.Games.Live.LiveSocket.Handle);
        app.MapGameHealth();
        // Dashboard JSON: connections, game-world players, room occupancy, process stats.
        app.MapGet("/info", (ServerInfoProvider provider) => provider.GetInfo());
        app.MapAvatars();
        app.MapGamesApi(); // /api/games… (the games origin itself: UseGamesOrigin, first in the pipeline)
        app.MapAgent();    // /agent/mcp (the MCP tools) + /agent/upload/… (their uploads)
        return app;
    }

    public static WebSocketOptions CreateWebSocketOptions(GameServerOptions options) => new()
    {
        KeepAliveInterval = TimeSpan.FromSeconds(options.WebSocketKeepAliveIntervalSeconds),
        // Abort the socket (faulting the pending ReceiveAsync, which tears down the
        // connection and its player) when a ping goes unanswered this long.
        KeepAliveTimeout = TimeSpan.FromSeconds(options.WebSocketKeepAliveTimeoutSeconds),
    };
}

# Игра-ссылка на портале и уход Voxel City из WsCore

Дата: 2026-12-11. Шаг 7 плана выделения (`~/projects/roadlancer/.plans/2026-12-09-extraction-plan.md`):
Voxel City стал ROADLANCER и живёт на своём сервере `https://roadlancer.gritsenko.biz`. На tox
остаётся карточка со ссылкой, сборка и модуль города из WsCore уходят.

## Решения (с автором, 2026-12-11)

1. **Игра-ссылка** — игра с внешним адресом (`ExternalUrl`) вместо сборки. Карточка, страница,
   обложка, скриншоты, превью ссылок и видимость — как у обычной игры. «Играть» открывает адрес в
   новой вкладке, а не во фрейме.
2. **Доски рекордов и чат игры на её странице скрыты.** У ссылки нет SDK: доски не пополнятся, а в
   комнату игры (`g-{id}`) никто не входит — блока «играют сейчас» нет.
3. **Нажатие «Играть» — отдельный счётчик «переходы»**, не запуск и не партия: время в игре и партии у
   ссылки не считаются, смешивать нельзя.
4. Ссылка главнее сборки: если у игры есть и релизы, и адрес — играется адрес. Релизы не удаляются
   (очистка адреса возвращает игру в фрейм), `complete_build` по-прежнему работает.
5. Адрес — только `https:`, абсолютный, без логина/пароля в нём, не длиннее 512; пустая строка
   очищает. Портал не ходит по нему и ничего не проверяет на той стороне.

## Сервер

### Данные — схема v15 (`SqliteChatStorage`)

- `games.external_url TEXT NOT NULL DEFAULT ''`, `games.clicks_total INTEGER NOT NULL DEFAULT 0`,
  `game_daily.clicks INTEGER NOT NULL DEFAULT 0` — по образцу v14 (`HasColumn` + `ALTER TABLE`).
  `game_hits` получает вид `'click'` (столбец `kind` уже есть).
- `StoredGame.ExternalUrl`, `StoredGameCounters.Clicks`, `GameDailyDelta` / `GameDay` / `GamePeriod`
  — `Clicks`. SELECT и upsert игр, сохранение счётчиков, `game_daily`, `SelectGameStats`.
- Тест миграции v14 → v15 в `SqliteChatStorageTests` (база v14 с игрой и счётчиками открывается,
  адрес пуст, переходы 0, данные на месте).

### Каталог (`GameCatalog`)

- `GameFields` + `ExternalUrl` (null — не трогать, `""` — очистить). `CleanExternalUrl`:
  `Uri.TryCreate(Absolute)`, схема `https`, без `UserInfo`, ≤ `MaxGameUrl` (512, в `GameServerOptions`),
  иначе 400 `bad_url`. Образец — `PushService.IsValidEndpoint`.
- `Create` / `Update` пишут адрес; `BroadcastCatalog` как обычно.
- `ToInfo`: `ExternalUrl`, `Clicks`.

### Протокол

- `GameInfo` (MemoryPack, версионная запись) — два поля **в конец**: `ExternalUrl`, `Clicks`.
  Перегенерировать TS (`network/protocol/GameInfo.ts`, читатель до 20 полей), старый клиент читает
  первые 18.
- Новый запрос `GameClickRequest` (TypeId 159: `GameId`, `Source` как у просмотра) → обработчик в
  `GameHandlers` → `GameAnalytics.Click`: как `View` (пауза 5 с на посетителя, свои люди не
  считаются) — `Count.Clicks++`, `Daily(clicks: 1)`, `AppendGameHit("click")`, `SaveCounters`.
  Только для игры-ссылки, которую посетитель видит (`CanSee`); иначе игнор.

### REST и MCP

- `GameBody` + `ExternalUrl`; `GameDto` + `ExternalUrl`, `Clicks`; `PATCH /api/games/{id}` принимает
  адрес. Статистика (`StatsTotals`, `StatsDto.days`, `GameRow`) — переходы.
- `create_project` / `update_project` — параметр `externalUrl` (описание: «a link game: Play opens
  this https address in a new tab instead of a hosted build; "" clears it»). `get_project` и
  `list_projects` его показывают.
- `Docs/agent.md` (таблица инструментов, раздел о ссылке), `Docs/index.md` (портал хранит игры и
  ссылки на игры).

## Страница портала (`WsCore.Client`)

- `PortalGame.externalUrl`, `clicks` (`WsClient.onGameCatalogEvent`).
- **Кнопка** (`PortalUI.showGame`): у игры-ссылки — `<a class="portal-play" href target="_blank"
  rel="noopener">Играть ↗</a>` (ссылка, а не `window.open` из обработчика — не ловится блокировщиком
  всплывающих окон), нажатие шлёт `GameClickRequest` и не трогает комнату. Иначе — как сейчас.
- У игры-ссылки на странице нет досок (`loadBoards` не зовётся), блока «играют сейчас» и строки
  версии; в мета — «переходов: N» вместо партий. Карточка в каталоге: «переходов: N», без «играют».
- `LobbyState.play` / `handleRoomJoined` / проверка обновления сборки — не для ссылок.
- **Редактор** (`GameEditor`): поле «Адрес игры (если она живёт на своём сайте)» + подсказка;
  `GamesApi.updateGame` шлёт `externalUrl`; ошибка `bad_url` — под полем.
- **Аналитика** (`Stats`, `StatsView`): плитка и строка итогов «Переходы», серия на дневном графике,
  столбец в таблицах портала и по дням.

## Тесты

- `GamesPortalTests`: адрес пишется / очищается / проверяется (http, мусор, логин в адресе, длина),
  переживает рестарт; игра-ссылка без релизов может быть публичной; ссылка главнее релиза.
- `GameAnalyticsTests`: переход считается с паузой, свои не считаются, черновик чужому — нет; запуски
  и партии не растут; рестарт сохраняет.
- `GamesHttpTests`, `AgentMcpTests`: `PATCH` и `update_project` с `externalUrl`, `bad_url`, `get_project`
  показывает адрес; статистика с переходами.
- `GameMediaTests`: превью страницы игры-ссылки такие же.
- Клиент: `LobbyState.test` — у игры-ссылки «Играть» — ссылка в новую вкладку, нажатие шлёт переход и
  не входит в комнату, досок нет; `GamesApi.test`, `Stats.test`, `protocol.test` (GameInfo с новыми
  полями и старый без них).

## Выкладка и перевод карточки

1. Релиз WsCore с игрой-ссылкой (тег, CI).
2. Карточка `voxel-city` на tox: `update_project` — название «ROADLANCER: Rock'n'Motor», описание из
   JAM, `externalUrl` `https://roadlancer.gritsenko.biz`; обложка — `og.png` ROADLANCER (решить
   при переводе). Слаг остаётся `voxel-city` (ссылки на страницу не ломаются).
3. Проверка в браузере: «Играть ↗» открывает игру, переход виден в аналитике, досок и «играют» нет.

## Уборка (отдельный релиз, после перевода карточки)

Удаляются: `Games/City/`, регистрация `CityGame`, `CitySeed` / `CityHoldSeconds`, `StoredCityPlayer` и
`SaveCityPlayer`, тесты города, `WsCore.Client/src/city/`, `vite.city.config.ts`, `build:city`,
`tools/city/`, абзацы о городе в CLAUDE.md / AGENTS.md, планы города в `.plans/` (`voxel-city-roadmap/`,
`2026-12-08-voxel-city-cyberpunk-plan.md`, `voxel_city_ref.png` — копии уже в roadlancer). Таблица
`city_live_players` удаляется миграцией v16. Live-канал (`Games/Live/`) и Mechs не трогаются;
`live/Server.test.ts` теряет случаи города. **Готово, когда:** `dotnet test` и `npm run test` зелёные,
`/live/voxel-city` на tox отвечает 404, карточка ведёт на roadlancer.

**Сделано в коде, не выпущено** (релиз удаляет таблицы в бою — ждёт подтверждения): v16 удаляет
и `city_live_players`, и старую `city_players`; `CityPlayback` переехал в `mechs/Playback` (им живут
мехи); `Integration/LiveSocketTests` вместо города проверяет имя UTF-8 через ростер мехов.

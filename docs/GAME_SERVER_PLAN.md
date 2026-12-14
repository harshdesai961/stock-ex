# Milestone 2 plan: running games on the server

**Status: approved 2026-12-12.** Decisions G1 to G4 (section 3) were confirmed by the developers
on 2026-12-12. Everything else follows `docs/PROJECT_SPEC.md` sections 6, 8, 9.1 and
12.2.

**Done when** (spec section 16): socket integration, projection-leak, authorization and
concurrency tests pass.

## 1. What already exists

M2's lobby half is built and merged (see `docs/STATUS.md`):

- **Socket tokens** (#15): a 5-minute signed token carries the account or guest id.
- **Socket gateway** (#17): the token is checked on connect, Origin is allowlisted, rate limits
  are kept in Redis, and broadcasts go through the Redis adapter.
- **Rooms** (#19): codes, seats, spectators, kick and host handover. Rooms are stored in Redis by
  `RoomStore`, which runs one change at a time per room: an in-process queue plus compare-and-set
  across instances.
- **Table chat** (#23).
- **The engine** (#33 to #40): `createGame`, `applyAction`, `applyTimeout`, `waitingFor`,
  `projectForPlayer`, `projectEvents`, `replay`, `chooseAction` and `Rng`.

This plan adds the game half: starting a game, playing it over sockets, timers, bots, presence,
rematch.

## 2. Principles

- **The server is authoritative.** Clients send intents. The server validates them with Zod,
  authorizes them, applies them through the engine and broadcasts the result.
- **Identity comes only from `socket.data.identity`**, never from a payload.
- **Only projections leave the server.** Every socket gets its own `projectForPlayer` view and
  `projectEvents` batch. Spectators get the `null` (spectator) view. A raw `GameState`, the seed
  (before Game Over) and the generator state never reach a socket.
- **Engine player ids are per-room member ids** (`m_…`). Account and guest ids stay in the
  server's Redis copy, as they do for rooms today.
- **One change at a time per room.** Actions, timeouts, bot moves and presence changes for a room
  all go through the same queue, plus a compare-and-set save. On top of that, the engine's
  `expectedVersion` check refuses stale moves.
- **A snapshot after every accepted change**, saved before anything is broadcast. If a server dies
  mid-broadcast, no state is lost.
- **Timers live on the server and survive restarts.** They are BullMQ delayed jobs, with the
  deadline also stored in the snapshot. Clients only display the countdown.
- **Every external input is Zod-checked:** socket payloads and BullMQ job payloads.

## 3. Decisions

| Id | Decision | Source |
|---|---|---|
| G1 | **Timers:** the host picks the trading-turn time from 30, 45, 60 or 90 seconds (default 45). Decisions (rights offers, Chairman/Director withdrawals, Share Suspended) always get 20 seconds; under R3, all Chairmen share one 20-second window, then all Directors share another. | Confirmed 2026-12-12 |
| G2 | **Disconnects:** during the 60-second grace period the timer keeps running; if it expires, the usual timeout default applies (R5). | Confirmed 2026-12-12 |
| G3 | **Leaving mid-game:** a Medium bot plays the seat at once with the AFK badge. If the player rejoins with the code, they can press **Take back control**. | Confirmed 2026-12-12 |
| G4 | **Idle players:** 3 timeouts in a row hand the seat to the Medium AFK bot until the player presses **Take back control**. Any move of their own resets the count. | Confirmed 2026-12-12 |
| G5 | **Countdown:** "Open the Market" counts down 3 seconds; the host can cancel it. | Plan default |
| G6 | **Bot delay:** a bot moves 1 to 2.5 seconds after its turn starts, picked with `node:crypto` (spec 6, "human-like delay"). | Plan default |
| G7 | **Joining mid-game:** newcomers can only watch. Seats are fixed once the market opens. | Plan default |
| G8 | **Bot names:** a fixed list of human-like names, always shown with the 🤖 badge (spec 9.1). | Plan default |

## 4. State and storage

### 4.1 Room changes

`RoomState` (`apps/server/src/rooms/room-rules.ts`) gains:

- **`status`:** `'lobby' | 'countdown' | 'playing' | 'finished'`.
- **Bot members:** `kind: 'bot'` with a `level` (`easy | medium | hard`) and a name from G8. They
  are added and removed by the host in the lobby.
- **Game settings in `RoomSettings`:**
  - `periods` (engine limits; default 5);
  - `startingCash` (₹6 to 10 lakh; default ₹6 lakh);
  - `turnSeconds` (G1);
  - `houseRules` (engine defaults).

  All are editable by the host in the lobby with `room:updateSettings`, and validated by Zod and
  then by the engine's `settingsProblem`.

### 4.2 The game snapshot

`stockex:game:<code>` in Redis, with the same TTL as the room and renewed on every write:

| Field | Purpose |
|---|---|
| `gameId` | Random id, for logs and (M4) the database |
| `state` | The engine `GameState` (secret, never sent as is) |
| `log` | Accepted `LogEntry[]` in order, so `replay` can rebuild or check the game |
| `seats` | Per seat: `control` (`human`, `bot` for a bot member, or `afk` for a Medium bot playing for a human), its bot `RngState` (every seat has one, so a bot can take any seat over and its choices replay exactly) and the owner's `idle` streak (G4) |
| `timer` | The current wait: kind, players, deadline (epoch ms) and length, for clients and restart recovery |
| `clock` | Turn, decision and bot-delay times, fixed when the game starts |
| `recentActions` | The last 200 `actionId`s with their replies, for idempotency |

A five-period, six-player game is a few hundred log entries, well within one Redis value.

### 4.3 One store for both

`RoomStore`'s queue and compare-and-set move into a small generic `KeyedStore`, used by both
rooms and games. A change that touches both (start, leave mid-game, rematch) updates the room and
then the game inside the same per-room queue.

### 4.4 Postgres (M4, not M2)

Finished games go to the `games`, `game_players` and `game_events` tables with match history in
M4. M2 already keeps everything that M4 needs to write: settings, players, seed, log and results.

## 5. Flows

### 5.1 Start

1. The host sends `room:start`.
2. The server checks: host only, status `lobby`, at least 2 seats filled (people and bots), and
   valid settings.
3. Status becomes `countdown`; a 3-second BullMQ job is scheduled (G5).
4. When the job fires, the server:
   - creates a seed with `randomBytes(16).toString('hex')`;
   - calls `createGame` with one `PlayerSetup` per seat (`id` = member id);
   - saves the snapshot and sets status to `playing`;
   - sends each socket its `game:state` and `game:events`;
   - schedules the first timer and any bot move.

### 5.2 Actions and decisions

`game:action` (trading) and `game:decision` (rights offer, privilege, suspension) carry
`{ actionId, version, action }`. The server handles each one in this order:

1. **Zod** checks the payload (the action schemas mirror the engine's `Action`; a compile-time
   test keeps them in step).
2. **Idempotency:** a repeated `actionId` gets its earlier reply and changes nothing.
3. **Authorization:**
   - the sender must be a seated member of this room;
   - their seat must be `human`-controlled (an AFK seat must press Take back control first);
   - the engine checks it is their move.
4. **The engine:** `applyAction(state, memberId, action, version)`. A refusal returns a typed
   error that includes the engine's code (`NOT_YOUR_TURN`, `STALE_VERSION`, …).
5. **Save** the snapshot (compare-and-set), then **broadcast** each socket's own view.
6. **Schedule** the next timer and any bot move.

### 5.3 Broadcasting

Each socket joins one **viewer channel** when it enters a room: `game:<code>:<memberId>` for its
own seat, or `game:<code>:watch` for spectators. The server picks it from the socket's verified
identity and seat, never from a payload. Each viewer (every seat, plus the spectators) is sent:

- `game:state`: `projectForPlayer(state, memberId or null)` plus the timer,
  `{ kind, playerIds, deadline, totalSeconds }` or null, mapped to the table's `TurnClock`;
- `game:events`: `projectEvents(events, memberId or null)` with the version range, for animations.

(The plan first had a separate `game:timer` event. The timer changes exactly when the state does,
so M2 PR 5 sends it inside `game:state`: one message, and a rejoin gets it for free.)

Emitting to a channel goes through the Redis adapter without asking the other servers anything.
(The first version used `fetchSockets()`, which waits for every server on the Redis to answer:
one server going away stalled broadcasts for 5 seconds and then failed them. Changed in M2 PR 4.)

### 5.4 Timers and bots (BullMQ)

There is one queue, `game` (ADR-0012), with Zod-checked job payloads
(`packages/shared/src/jobs.ts`):

- **`timeout`:** scheduled after every accepted change, for the new wait. The job id
  `code.version.timeout` stops duplicates (BullMQ ids can't contain `:`). All Chairmen share one
  20-second window, then all Directors (R3), so a privilege step keeps its deadline while its
  members decide. When it fires, the server calls
  `applyTimeout(state, version)` in the room queue; a stale job is refused by the engine and
  ignored. Each timeout also counts towards that player's idle streak (G4).
- **`bot`:** for each waiting seat controlled by `bot` or `afk`, delayed 1 to 2.5 seconds (G6).
  It calls `chooseAction(level, projectForPlayer(state, seat), rng)` with the seat's stored
  generator; AFK seats use Medium. The move goes through the same path as a human action, so the
  engine checks bots too. If a bot move is refused (a bug), the server logs it and lets the timer
  default apply.
- **`countdown`** (G5) and **`afk`** (section 5.5).
- **Restart recovery:** jobs live in Redis, so a restart loses none. A crash between saving a
  change and adding its jobs could, so on boot the server re-adds the jobs for every live game
  and countdown. The fixed job ids make that safe; a deadline already past fires straight away.
- **Timings** come from the starting server's `GAME_TIMING` (tests inject a short clock) and are
  stored in the snapshot, so every server runs the same clock for that game.

The worker runs inside the game server. The M6 AI worker uses its own queue.

### 5.5 Presence, AFK and leaving

| Event | What happens |
|---|---|
| Socket drops mid-game | If it was their last tab, the member is marked away with the time (`awaySince`) and an `afk` job is set for +60 s. The timer keeps running (G2). |
| Back within 60 s | `room:join` returns the room and `game:state` and clears `awaySince`, so the `afk` job finds them back and does nothing; the seat stays human. |
| Not back after 60 s | The seat becomes `afk`; a Medium bot plays it, with the AFK badge in `game:state`'s `control`. |
| Leave mid-game | The member stays on the seat list as away; the seat becomes `afk` at once (G3). |
| 3 timeouts in a row | The seat becomes `afk` (G4). |
| `game:takeBackControl` | The player's own seat only: back to `human`, idle streak reset. |
| Host leaves mid-game | Host passes to the next connected person, as in the lobby today. |

Spectators who drop are removed, as today.

**Tabs without a round trip.** The room keeps each member's open socket ids, so a disconnect
knows whether another tab is still open without asking the other servers (`fetchSockets()`
waited up to 5 seconds when one had gone; changed in M2 PR 6). A kick reaches every tab through
the member's own channel, `member:<code>:<memberId>`. A server that crashes leaves its socket ids
behind, so such a player looks connected; the idle streak (G4) still hands their seat to a bot.

The AFK badge travels in `game:state` (`control`, by player id) rather than `room:state`: it
belongs to the game, and a rejoin gets it with the state.

### 5.6 Game over and rematch

- On `GAME_OVER` the status becomes `finished`. Each socket gets the final view (with the seed)
  and the results. The snapshot is kept until the room expires.
- `room:rematch` (host only) takes `{ mode: 'same-table' | 'lobby' }`:
  - **same table:** a new seed and game with the same seats and bots; AFK seats go back to
    human;
  - **lobby:** status `lobby`, game snapshot deleted, settings kept.
- A player who is not connected when the market opens (in a first game or a rematch) starts with
  a bot in their seat (`afk`), so the table doesn't wait on timeouts; they take it back on return.
- Anyone joining after Game Over watches and gets the final view, seed included. The stored log
  replays to exactly the final state (tested), ready for M4's match history.

### 5.7 Graceful shutdown

The server stops accepting game events (new events get an `unavailable` error) and lets the room
queues drain; snapshots are already saved after every change. Then it closes the BullMQ worker,
closes the sockets and quits.

Built as: every client event runs through `InFlight.serve` (refused once shutdown begins,
guarded so an exception still gets a typed reply, and tracked). Shutdown stops accepting, closes
the worker (running jobs finish, no new ones start), waits for tracked handlers, then closes the
sockets; their disconnect handlers finish before Redis closes.

## 6. Socket contracts (`packages/shared`)

These are spec section 6's event names, which the server doesn't handle yet.

| Direction | Event | Payload |
|---|---|---|
| Client → server | `room:updateSettings` | Partial settings (host, lobby only) |
| | `room:addBot` / `room:removeBot` | `{ level }` / `{ memberId }` (host, lobby only) |
| | `room:start` / `room:cancelStart` | `{}` (host) |
| | `room:rematch` | `{ mode }` (host, finished only) |
| | `game:action` | `{ actionId, version, action }`, where `action` is BUY, SELL, PASS or a windfall |
| | `game:decision` | `{ actionId, version, action }`, where `action` is RIGHTS_OFFER, PRIVILEGE or SUSPEND |
| | `game:takeBackControl` | `{}` |
| Server → client | `game:state` | Own `PlayerView`, the timer `{ kind, playerIds, deadline, totalSeconds }` or null, plus control badges |
| | `game:events` | `{ fromVersion, toVersion, events }` |

Every client event answers with an acknowledgement or a typed error. Game errors carry the
engine's code. Game events count towards the existing per-socket and per-user rate limits;
`room:addBot` counts towards the spec's "20 rooms or bots a minute".

## 7. Tests (the done-when)

| Kind | What it proves | Where |
|---|---|---|
| Unit | Lobby rules for bots, settings, start, rematch and control changes, as pure functions like `room-rules.ts` | `apps/server/src/**/*.test.ts` |
| Socket integration | Two clients play turns; spectators watch; a refresh within 60 s gets the seat back; a timer fires and passes (with a test-only short clock injected through DI, not an env variable); a full bot game finishes | `apps/server/test/game*.int.test.ts` |
| Projection leak | Every payload sent to every socket during a whole bot game is captured and searched: no other player's card ids before the reveal, no seed before Game Over, no generator state, no account or guest ids | `apps/server/test/game-leak.int.test.ts` |
| Authorization | Acting for another seat, acting as a spectator, a non-host starting or adding bots, acting on an AFK seat, a stale version: all refused | `apps/server/test/game-auth.int.test.ts` |
| Concurrency | The same action sent 20 times at once, and from two server instances on the same Redis, is applied exactly once; two players can't both take the last shares in the bank | `apps/server/test/game-concurrency.int.test.ts` |

## 8. Pull requests, about 400 lines each

1. **Plan.** This file; `docs/STATUS.md` (M1 done, M2 plan); decisions G1 to G8. *(This PR.)*
2. **Lobby for games.** Settings, bots in seats, `room:updateSettings`, `room:addBot`,
   `room:removeBot`, shared contracts, and the unit tests for them.
3. **Start and state.** `KeyedStore`, the game snapshot, `room:start` with the countdown,
   `createGame`, per-socket `game:state` and `game:events`, and the game state on rejoin.
4. **Actions.** `game:action` and `game:decision` with idempotency, versions and authorization;
   the leak and authorization tests.
5. **Timers and bots.** BullMQ (with its DECISIONS row), the `game` queue and worker,
   `game:timer`, timeouts, bot moves, and restart recovery.
6. **Presence.** The grace period, AFK after 60 s, leaving mid-game, the idle streak, and
   `game:takeBackControl`.
7. **Finish.** Game over, rematch, graceful shutdown, the concurrency tests (two instances),
   `docs/THREAT_MODEL.md` rows, and the M2 notes in `docs/LEARNING.md`.

Each PR keeps `pnpm lint`, `pnpm typecheck`, `pnpm test` and the server integration tests green,
and updates `docs/STATUS.md`.

## 9. Not in M2

- **Public room directory** ("All rooms"): built with that screen in M3. Rooms already have a
  `visibility` setting.
- **Writing finished games to Postgres, match history and replays:** M4 (section 4.4).
- **Chat moderator screen:** later; reports are already queued.
- **The table screen wired to real games:** M3, which maps `PlayerView` to the existing
  `TableView`.

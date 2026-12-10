# Milestone 1 plan: the game engine, bots and simulator

**Status: approved 2026-12-09**, with fast-check for the property tests (section 11). The rules it implements are in `docs/rules/rules.md`; rule ids (R1, R2, …) refer to
the rulings there.

**Done when** (spec section 16):

- All engine unit and property tests pass.
- 1,000 simulated six-player games finish without errors.
- Hard bots beat Easy bots in more than 60% of games.

The server wiring (sockets, timers, Redis, BullMQ) is Milestone 2 and is not part of this plan,
but the API below is shaped for it.

## 1. Principles

- **Pure and deterministic.** No I/O, clock, `Math.random` or `process` (ESLint already enforces
  this in `packages/engine`). The same seed, settings, players and action log always give the
  same state, so a game can be replayed and checked.
- **The server owns time.** The engine never reads a clock. It says what it is waiting for and
  who must act; the server runs the timer and calls `applyTimeout` when it expires.
- **All or nothing.** `applyAction` either returns the new state and its events, or an error with
  the old state untouched. State objects are never mutated; each action returns a fresh one.
- **The projection is the anti-cheat boundary.** Nothing leaves the engine except through
  `projectForPlayer`: no other player's hand, no deck order and no seed until the game is over.
- **Integers only.** Rupees and shares are integers. Percentages are worked out in integer
  arithmetic, so there is no floating-point rounding.

## 2. Files

```
packages/engine/src/
  index.ts                  public API (the only import path for apps)
  config/companies.ts       exists today
  config/settings.ts        GameSettings, house rules, defaults, Zod-free validation
  core/rng.ts               seeded PRNG (sfc32 from a 128-bit hex seed) + Fisher–Yates shuffle
  core/deck.ts              the 108 cards with stable ids; deal()
  core/types.ts             GameState, Phase, Player, Card, Action, Decision, EngineEvent, EngineError
  core/create.ts            createGame()
  core/apply.ts             applyAction(): validate → reduce → events
  core/legal.ts             getLegalActions()
  core/timeout.ts           applyTimeout()
  rules/trading.ts          buy, sell, pass, turn order, rounds
  rules/windfalls.ts        Loan Stock, Debenture, Rights Issue (+ offers sub-phase)
  rules/roles.ts            Chairman / Director selection and threshold tracking (R2)
  rules/resolution.ts       reveal → privileges → movement → suspensions → prices → currency → insolvency
  rules/scoring.ts          net worth, final placement
  view/project.ts           projectForPlayer() → PlayerView
  view/types.ts             PlayerView (what the web TableView is built from)
  replay.ts                 replay(seed, settings, players, actions) → state
  bots/{index,easy,medium,hard}.ts
  sim/{cli,run}.ts          the simulator (exists as a stub)
```

Tests sit beside each file (`*.test.ts`), plus `test/properties/*.test.ts` for property tests.

## 3. Key types (sketch)

```ts
type PlayerId = string;              // opaque, assigned by the server
type Seat = 0 | 1 | 2 | 3 | 4 | 5;

type Card =
  | { id: CardId; kind: 'price'; companyId: CompanyId; value: number }
  | { id: CardId; kind: 'currency'; up: boolean }
  | { id: CardId; kind: 'windfall'; windfall: 'SHARE_SUSPENDED' | 'LOAN_STOCK_MATURED' | 'DEBENTURE' | 'RIGHTS_ISSUE' };

interface PlayerState {
  id: PlayerId; seat: Seat; name: string; isBot: boolean;
  cash: number;
  holdings: Record<CompanyId, number>;
  hand: readonly Card[];
  reachedAt: Record<CompanyId, { chairman: number | null; director: number | null }>; // R2
}

// One state type; `phase` is a discriminated union carrying only what that phase needs.
type Phase =
  | { kind: 'TRADING'; round: 1 | 2 | 3; turnSeat: Seat; turnsTaken: number }
  | { kind: 'RIGHTS_ISSUE_OFFERS'; companyId: CompanyId; queue: readonly OfferSlot[]; resume: TradingCursor }
  | { kind: 'PRIVILEGES'; step: 'CHAIRMEN' | 'DIRECTORS'; pending: readonly PrivilegeSlot[]; withdrawn: readonly CardId[] }
  | { kind: 'SUSPENSIONS'; queue: readonly SuspensionSlot[]; frozen: readonly CompanyId[] }
  | { kind: 'GAME_OVER'; results: readonly Placement[] };
// Reveal, movement, prices, currency and settlement need no input, so they run inside one
// transition and appear as events (the UI animates them from the events).

interface GameState {
  version: number;                 // stateVersion: +1 on every accepted change
  seq: number;                     // action sequence number, used for R2 tie-breaks
  settings: GameSettings;
  rngState: RngState;              // continues across periods; secret
  period: number;                  // 1-based
  startSeat: Seat;
  players: readonly PlayerState[];
  companies: Record<CompanyId, { price: number; bank: number; insolvent: boolean; history: readonly number[]; lastNonZero: number }>;
  phase: Phase;
}

type Action =
  | { type: 'BUY'; companyId: CompanyId; qty: number }
  | { type: 'SELL'; companyId: CompanyId; qty: number }
  | { type: 'PASS' }
  | { type: 'PLAY_LOAN_STOCK'; cardId: CardId }
  | { type: 'PLAY_DEBENTURE'; cardId: CardId; companyId: CompanyId }
  | { type: 'PLAY_RIGHTS_ISSUE'; cardId: CardId; companyId: CompanyId; qty: number }
  // decisions (the server's `game:decision`)
  | { type: 'RIGHTS_OFFER'; qty: number }                      // 0 = decline
  | { type: 'PRIVILEGE'; companyId: CompanyId; cardId: CardId | null } // null = decline
  | { type: 'SUSPEND'; cardId: CardId; companyId: CompanyId | null };

type EngineError = { code: 'NOT_YOUR_TURN' | 'WRONG_PHASE' | 'STALE_VERSION' | 'BAD_QUANTITY'
  | 'NOT_ENOUGH_CASH' | 'BANK_SHORT' | 'NOT_ENOUGH_SHARES' | 'INSOLVENT' | 'NO_SUCH_CARD'
  | 'CARD_NOT_PLAYABLE' | 'NOT_ALLOWED'; message: string };
```

Events are typed records such as `TRADE`, `WINDFALL_PLAYED`, `RIGHTS_TAKEN`, `HANDS_REVEALED`,
`CARD_WITHDRAWN`, `COMPANY_FROZEN`, `PRICE_MOVED`, `CURRENCY_APPLIED`, `INSOLVENCY_CHANGED`,
`ROLES_CHANGED`, `PERIOD_STARTED`, `GAME_OVER`. Each carries only public facts except
`PERIOD_STARTED`, whose private part (each hand) is split out per player by the projection.

## 4. Public API

```ts
createGame(settings, players, seed): GameState               // validates settings; deals period 1
applyAction(state, playerId, action, expectedVersion): { state; events } | { error: EngineError }
getLegalActions(state, playerId): LegalActions              // what the UI and bots may offer
waitingFor(state): { kind; playerIds; timeout: 'turn' | 'decision' } | null  // what the server times
applyTimeout(state): { state; events }                       // R5 defaults for whoever is pending
projectForPlayer(state, playerId | 'spectator'): PlayerView
replay(settings, players, seed, log): GameState              // re-runs a game for checks and replays
```

`expectedVersion` gives the stale-action check from spec section 5. The server adds idempotency
and the per-room queue on top.

## 5. Randomness

- The server makes a 128-bit seed with `node:crypto` and passes it as 32 hex characters.
- The engine turns it into an **sfc32** generator state, written in-house in about 30 lines, so
  there is no dependency. sfc32 passes PractRand, is tiny and is common in games.
- Shuffling uses Fisher–Yates with rejection sampling, so every order is equally likely (no
  modulo bias).
- One generator runs through the whole game: the starting player, then each period's shuffle.
  Its state lives in `GameState` and never reaches a client. The seed is revealed in the
  `GAME_OVER` view, so players can replay the deal and check it.

## 6. Projection (anti-cheat)

`PlayerView` contains:

- public data: prices, history, bank supply, insolvency, holdings, cash, net worth, roles, the
  phase, whose turn it is, and the tape (built from public events);
- the viewer's own hand;
- the viewer's legal actions (`getLegalActions`), so a bot or the M6 LLM bot needs nothing else;
- other players' card **counts** only;
- after the reveal, every hand for that period.

It is plain JSON (no classes or functions), so the same object can go over a socket, into a
bot, or be summarised for a model prompt.

It never contains `rngState`, the undealt cards or, before the end of the game, the seed. The web
`TableView` maps straight from it: today's sample-data preview becomes the real screen in
Milestone 3.

## 7. Bots (`bots/`)

`chooseAction(view: PlayerView, rng): Action`, with the legal actions inside the view. Bots see
only their own projection (spec section 9.1) and use their own seeded generator, so simulations
repeat exactly. This contract is the seam for the M6 LLM bot (spec 9.2): it is one more
implementation, with Hard as its fallback. The bots' helpers (expected movement per company,
`simulateAction`) are pure functions of the view, so they double as the LLM bot's tools.

- **Easy:** a random legal action, slightly weighted towards companies its own cards favour.
- **Medium:** expected movement = sum of its own cards. It buys the best expected return per
  rupee, sells expected losers, plays windfalls when they help, and accepts rights offers when
  ₹10 is below the expected price.
- **Hard:** card counting: expected rest-of-table sum for a company =
  `−ownSum × 10(P − 1) / 98`. It also reads public trades as signals, aims for the Chairman and
  Director thresholds, accounts for currency and Share Suspended, and values holdings at the
  expected final price in the last period.

## 8. Simulator

`pnpm sim -- --players 6 --periods 5 --bots hard,medium,easy --games 1000 [--seed abc]` runs games
in one process. It prints win rates per bot level, average net worth, price distributions per
company, how often each windfall is played, and any engine errors (expected: none). It exits
non-zero if any game fails, so CI can run a small batch.

## 9. Tests

**Unit tests (examples, all with fixed seeds):**

- **Deck and setup:** the deck has 108 cards with the exact composition; each company's cards
  sum to 0; card ids are unique; the deal gives 10 each; period 1's starting player comes from
  the seed and later periods rotate.
- **Trading:**
  - buy and sell legality: lots, cash, bank supply, holdings, insolvency;
  - three rounds then resolution;
  - the turn order wraps around the table.
- **Windfalls:**
  - Loan Stock adds ₹1,00,000;
  - Debenture is legal only against an insolvent holding and pays the opening price (and
    `lastNonZero`);
  - Rights Issue entitlements (13,000 → 6,000), R1, R7, the order when the bank runs short, and
    timeouts.
- **Roles:** Chairman and Director selection, R2 (reset after dropping below), Director ties,
  several roles per player.
- **Resolution:**
  - privileges R3 (Chairman before Director, at most one card per company, timeout defaults);
  - movement;
  - suspensions in order, with two cards from one player;
  - `max(0, …)` and R8;
  - currency: flat and scaled modes, R4 rounding (₹2,500 → ₹5,000), and the cap at the
    player's cash;
  - insolvency on and off;
  - hands discarded.
- **Scoring:** net worth, cash tie-break, shared placements.
- **Errors:** every `EngineError` code is triggered at least once, and the state is unchanged.

**Property tests**, run over thousands of random seeds and random legal play:

- **Shares are conserved:** holdings plus the bank equal 2,00,000 for every company, always.
- **Nothing goes negative:** cash, prices and holdings stay ≥ 0, and quantities are multiples of
  1,000.
- **Replays match:** `replay(log)` deep-equals the live state, and the same seed and actions
  give the same events.
- **No leaks:** a projection never contains another player's hand before the reveal, the
  `rngState`, or the seed before the end of the game (checked by searching the serialised view).
- **Errors change nothing:** every rejected action leaves the state untouched.
- **Games always finish:** each one ends after exactly N periods.

**Simulator check:** 1,000 six-player games with no errors, Hard beating Easy in more than 60%.
This runs as a separate script, not in every CI run, because it is slow; CI runs 50 games.

## 10. Pull requests, about 400 lines each

1. **Rules and plan.** `docs/rules/rules.md`, this plan and its DECISIONS rows. *(This PR.)*
2. **Core.** PRNG, deck, settings, types, `createGame`, deck and determinism tests.
3. **Trading.** Buy, sell, pass, turns and rounds, `getLegalActions`, `applyTimeout` for turns,
   the trading tests.
4. **Windfalls.** Loan Stock, Debenture, Rights Issue and the offers sub-phase.
5. **Resolution.** Roles, privileges, movement, suspensions, prices, currency, insolvency,
   scoring and game over.
6. **Projection and replay.** `projectForPlayer`, `replay`, the leak and replay property tests.
7. **Bots and simulator.** Easy, Medium and Hard, the simulator CLI, and the 1,000-game run.

Each PR keeps `pnpm lint`, `pnpm typecheck` and `pnpm test` green, and appends to
`docs/LEARNING.md` at the end of the milestone.

## 11. Decisions

- **fast-check** (MIT, widely used, maintained) is a dev dependency of `packages/engine` for the
  property tests: it shrinks a failing random game to the smallest one that still fails. It is
  test-only and never ships in `dist/`. Approved 2026-12-09.

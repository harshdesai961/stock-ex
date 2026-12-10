// End of a Bargain Period (rules.md section 6), in the spec's strict order:
// reveal → privileges → movement → Share Suspended → prices → currency → insolvency → discard →
// next period or game over.
//
// Steps that need nobody's input run straight through inside one transition and are reported as
// events; the engine only stops in PRIVILEGES and SUSPENSIONS, where players decide.

import { COMPANIES, type CompanyId } from '../config/companies.js';
import type { Card, CardId } from '../core/deck.js';
import { clockwiseFrom, dealPeriod, nextSeat } from '../core/period.js';
import { Rng } from '../core/rng.js';
import { companyOf, fail, ok, perCompany, playerById, withPlayer } from '../core/state.js';
import type {
  CompanyState,
  EngineEvent,
  EngineResult,
  GameState,
  PlayerState,
  PriceChange,
  PrivilegeSlot,
  SuspensionSlot,
} from '../core/types.js';
import { allRoles, companyRoles } from './roles.js';
import { finalResults } from './scoring.js';

const CURRENCY_STEP_PERCENT = 10;
const CURRENCY_ROUNDING = 5_000;

type PriceCard = Extract<Card, { kind: 'price' }>;

const priceCardsOf = (hand: readonly Card[], companyId: CompanyId): PriceCard[] =>
  hand.filter((c): c is PriceCard => c.kind === 'price' && c.companyId === companyId);

/** Hands in clockwise order from the starting player, the order every tie-break uses (R6). */
const handsInOrder = (state: GameState) => clockwiseFrom(state.players, state.startSeat);

/** The single most negative card of a company in these hands, or null if none is negative (R11). */
function mostNegative(players: readonly PlayerState[], companyId: CompanyId): PriceCard | null {
  let best: PriceCard | null = null;
  for (const player of players) {
    for (const card of priceCardsOf(player.hand, companyId)) {
      if (card.value < 0 && (best === null || card.value < best.value)) best = card;
    }
  }
  return best;
}

/** Sum of a company's price cards still in hands. */
function movementOf(state: GameState, companyId: CompanyId): number {
  return state.players.reduce(
    (sum, p) => sum + priceCardsOf(p.hand, companyId).reduce((s, c) => s + c.value, 0),
    0,
  );
}

const movements = (state: GameState) => perCompany(({ id }) => movementOf(state, id));

// ── Reveal and privileges ─────────────────────────────────────────────────────────────────

/** Trading is over: reveal every hand, name the roles and start the privileges. */
export function closeTrading(state: GameState, events: EngineEvent[]): EngineResult {
  return startPrivileges(
    state,
    'CHAIRMEN',
    [],
    [
      ...events,
      { type: 'TRADING_CLOSED', period: state.period },
      {
        type: 'HANDS_REVEALED',
        hands: Object.fromEntries(state.players.map((p) => [p.id, p.hand.map((c) => c.id)])),
      },
      { type: 'ROLES_ASSIGNED', roles: allRoles(state) },
    ],
  );
}

function chairmanSlots(state: GameState): PrivilegeSlot[] {
  return COMPANIES.flatMap(({ id }) => {
    const { chairmanId } = companyRoles(state, id);
    const card = chairmanId === null ? null : mostNegative(handsInOrder(state), id);
    return chairmanId !== null && card
      ? [{ companyId: id, playerId: chairmanId, role: 'CHAIRMAN' as const, options: [card.id] }]
      : [];
  });
}

function directorSlots(state: GameState, withdrawn: readonly CompanyId[]): PrivilegeSlot[] {
  const anyCard = state.settings.houseRules.directorMayWithdrawAnyOwnCard;
  return COMPANIES.flatMap(({ id }) => {
    if (withdrawn.includes(id)) return [];
    const { directorId } = companyRoles(state, id);
    const director = directorId === null ? undefined : playerById(state, directorId);
    if (!director) return [];
    const own = priceCardsOf(director.hand, id);
    const worst = mostNegative([director], id);
    const options = anyCard ? own.map((c) => c.id) : worst ? [worst.id] : [];
    return options.length > 0
      ? [{ companyId: id, playerId: director.id, role: 'DIRECTOR' as const, options }]
      : [];
  });
}

/** Opens a privilege step, skipping it when nobody has anything to withdraw. */
function startPrivileges(
  state: GameState,
  step: 'CHAIRMEN' | 'DIRECTORS',
  withdrawn: readonly CompanyId[],
  events: EngineEvent[],
): EngineResult {
  const pending = step === 'CHAIRMEN' ? chairmanSlots(state) : directorSlots(state, withdrawn);
  if (pending.length > 0) {
    return ok({ ...state, phase: { kind: 'PRIVILEGES', step, pending, withdrawn } }, events);
  }
  return step === 'CHAIRMEN'
    ? startPrivileges(state, 'DIRECTORS', withdrawn, events)
    : startSuspensions(state, events);
}

function withdrawCard(state: GameState, cardId: CardId): { state: GameState; fromId: string } {
  const owner = state.players.find((p) => p.hand.some((c) => c.id === cardId));
  if (!owner) throw new Error(`Card ${cardId} is in no hand.`); // options always come from hands
  return {
    state: withPlayer(state, { ...owner, hand: owner.hand.filter((c) => c.id !== cardId) }),
    fromId: owner.id,
  };
}

/** A Chairman or Director withdraws one of their options, or declines with null. */
export function decidePrivilege(
  state: GameState,
  player: PlayerState,
  companyId: CompanyId,
  cardId: CardId | null,
  timedOut: boolean,
): EngineResult {
  const { phase } = state;
  if (phase.kind !== 'PRIVILEGES') return fail('WRONG_PHASE', 'No privileges are being decided.');
  const slot = phase.pending.find((s) => s.companyId === companyId && s.playerId === player.id);
  if (!slot) return fail('NOT_YOUR_TURN', 'You have no privilege to use for this company.');
  if (cardId !== null && !slot.options.includes(cardId)) {
    return fail('CARD_NOT_PLAYABLE', 'You may not withdraw that card.');
  }

  let next = state;
  const events: EngineEvent[] = [];
  if (cardId === null) {
    events.push({
      type: 'PRIVILEGE_DECLINED',
      companyId,
      playerId: player.id,
      role: slot.role,
      timedOut,
    });
  } else {
    const taken = withdrawCard(state, cardId);
    next = taken.state;
    events.push({
      type: 'CARD_WITHDRAWN',
      companyId,
      playerId: player.id,
      role: slot.role,
      cardId,
      fromPlayerId: taken.fromId,
      timedOut,
    });
  }
  const pending = phase.pending.filter((s) => s !== slot);
  const withdrawn = cardId === null ? phase.withdrawn : [...phase.withdrawn, companyId];
  if (pending.length > 0) {
    return ok({ ...next, phase: { ...phase, pending, withdrawn } }, events);
  }
  return phase.step === 'CHAIRMEN'
    ? startPrivileges(next, 'DIRECTORS', withdrawn, events)
    : startSuspensions(next, events);
}

/**
 * Time ran out for everyone still deciding (R5): a Chairman withdraws the most negative card; a
 * Director withdraws their own most negative card of that company if they have one.
 */
export function timeOutPrivileges(state: GameState): EngineResult {
  const { phase } = state;
  if (phase.kind !== 'PRIVILEGES') return fail('WRONG_PHASE', 'No privileges are being decided.');
  let current = state;
  const events: EngineEvent[] = [];
  for (const slot of phase.pending) {
    const player = playerById(current, slot.playerId);
    if (!player) continue;
    const worst = mostNegative([player], slot.companyId);
    const choice =
      slot.role === 'CHAIRMAN'
        ? (slot.options[0] ?? null)
        : worst && slot.options.includes(worst.id)
          ? worst.id
          : null;
    const result = decidePrivilege(current, player, slot.companyId, choice, true);
    if (!result.ok) return result;
    current = result.state;
    events.push(...result.events);
  }
  return ok(current, events);
}

// ── Share Suspended ──────────────────────────────────────────────────────────────────────

function startSuspensions(state: GameState, events: EngineEvent[]): EngineResult {
  const queue: SuspensionSlot[] = handsInOrder(state).flatMap((player) =>
    player.hand
      .filter((c) => c.kind === 'windfall' && c.windfall === 'SHARE_SUSPENDED')
      .map((c) => ({ playerId: player.id, cardId: c.id })),
  );
  const withMovements: EngineEvent[] = [
    ...events,
    { type: 'MOVEMENTS_COMPUTED', movements: movements(state) },
  ];
  if (queue.length === 0) return settle(state, [], withMovements);
  return ok({ ...state, phase: { kind: 'SUSPENSIONS', queue, frozen: [] } }, withMovements);
}

/** The Share Suspended card at the front of the queue freezes a company, or goes unused. */
export function decideSuspension(
  state: GameState,
  player: PlayerState,
  companyId: CompanyId | null,
  timedOut: boolean,
): EngineResult {
  const { phase } = state;
  if (phase.kind !== 'SUSPENSIONS') return fail('WRONG_PHASE', 'No Share Suspended card is open.');
  const [slot, ...queue] = phase.queue;
  if (slot?.playerId !== player.id) return fail('NOT_YOUR_TURN', 'It is not your card to use.');
  const frozen =
    companyId === null || phase.frozen.includes(companyId)
      ? phase.frozen
      : [...phase.frozen, companyId];
  const events: EngineEvent[] = [
    { type: 'SUSPENSION_USED', playerId: player.id, cardId: slot.cardId, companyId, timedOut },
  ];
  if (queue.length > 0) return ok({ ...state, phase: { ...phase, queue, frozen } }, events);
  return settle(state, frozen, events);
}

// ── Settlement ───────────────────────────────────────────────────────────────────────────

/** 10% (or 10% × |net| when scaled) of cash, to the nearest ₹5,000 with halves rounded up (R4). */
export function currencyAmount(cash: number, percent: number): number {
  const half = (100 * CURRENCY_ROUNDING) / 2;
  return Math.floor((cash * percent + half) / (100 * CURRENCY_ROUNDING)) * CURRENCY_ROUNDING;
}

function currencyNet(state: GameState): number {
  return state.players.reduce(
    (net, p) => net + p.hand.reduce((n, c) => (c.kind === 'currency' ? n + (c.up ? 1 : -1) : n), 0),
    0,
  );
}

function settle(
  state: GameState,
  frozen: readonly CompanyId[],
  events: EngineEvent[],
): EngineResult {
  const changes: PriceChange[] = [];
  const insolvency: EngineEvent[] = [];
  const companies = perCompany<CompanyState>(({ id }) => {
    const company = companyOf(state, id);
    const isFrozen = frozen.includes(id);
    const movement = movementOf(state, id);
    // A frozen company keeps its price, insolvent or not (R8).
    const to = isFrozen ? company.price : Math.max(0, company.price + movement);
    changes.push({ companyId: id, from: company.price, to, movement, frozen: isFrozen });
    const insolvent = to === 0;
    if (insolvent !== company.insolvent) {
      insolvency.push({ type: 'INSOLVENCY_CHANGED', companyId: id, insolvent });
    }
    return {
      ...company,
      price: to,
      insolvent,
      history: [...company.history, to],
      lastNonZero: to > 0 ? to : company.lastNonZero,
    };
  });

  const net = currencyNet(state);
  const size =
    state.settings.houseRules.currencyMode === 'scaled'
      ? CURRENCY_STEP_PERCENT * Math.abs(net)
      : CURRENCY_STEP_PERCENT;
  const percent = net === 0 ? 0 : Math.sign(net) * size;
  const changesByPlayer = state.players.map((p) => {
    const amount = currencyAmount(p.cash, Math.abs(percent));
    // A payment never takes cash below zero.
    return {
      player: p,
      change: percent > 0 ? amount : percent < 0 ? -Math.min(amount, p.cash) : 0,
    };
  });
  const adjustments = Object.fromEntries(
    changesByPlayer.map(({ player, change }) => [player.id, change]),
  );
  const players = changesByPlayer.map(({ player, change }) => ({
    ...player,
    cash: player.cash + change,
    hand: [],
  }));

  const settled: GameState = { ...state, companies, players };
  const all: EngineEvent[] = [
    ...events,
    { type: 'PRICES_SETTLED', changes },
    { type: 'CURRENCY_APPLIED', net, percent, adjustments },
    ...insolvency,
  ];
  return state.period >= state.settings.periods ? gameOver(settled, all) : nextPeriod(settled, all);
}

function nextPeriod(state: GameState, events: EngineEvent[]): EngineResult {
  const startSeat = nextSeat(state.players, state.startSeat);
  const period = state.period + 1;
  const rng = new Rng(state.rng);
  const dealt = dealPeriod(state.players, startSeat, period, rng, state.settings.houseRules);
  return ok(
    {
      ...state,
      period,
      startSeat,
      rng: rng.snapshot(),
      players: dealt.players,
      phase: { kind: 'TRADING', round: 1, turnSeat: startSeat, turnsTaken: 0 },
    },
    [...events, dealt.event],
  );
}

function gameOver(state: GameState, events: EngineEvent[]): EngineResult {
  const results = finalResults(state);
  return ok({ ...state, phase: { kind: 'GAME_OVER', results } }, [
    ...events,
    { type: 'GAME_OVER', results, seed: state.seed },
  ]);
}

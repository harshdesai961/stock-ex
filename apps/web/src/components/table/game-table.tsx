'use client';

import { formatRupees, formatSignedRupees, type ChatMessage } from '@stock-ex/shared';
import { LOT_SIZE, type CompanyId } from '@stock-ex/engine';
import {
  ArrowLeft,
  BookOpen,
  ChartLine,
  ChevronDown,
  Eye,
  Maximize,
  Minimize,
  Volume2,
  VolumeX,
} from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import {
  companyConfig,
  formatClock,
  nextTraderId,
  type CardView,
  type CompanyView,
  type TablePhase,
  type TableView,
} from '@/lib/table-view';
import { AdSlot } from './ad-slot';
import { DeedTile, type DeedActions } from './deed-tile';
import { CardBack, GameCard } from './game-cards';
import { CompanyLogo, NoteKey, RoleRosette, type RoleKind } from './pieces';
import { PriceHistory } from './price-history';
import { AskRules } from '../ask-rules';
import { RulesCard } from './rules-card';
import { TableChat } from './table-chat';
import { TableDialog } from './table-dialog';
import { useFullscreen, useMediaQuery, useRoomDetails, useSoundSwitch } from './table-hooks';
import { TraderRow } from './trader-row';

// The game screen (spec 10, screen 5) as broadsheet columns: traders on the left, the Big Board
// in the middle, the market tape and chat on the right and your cards along the bottom. On
// desktop screens it fits the window without page scrolling (table.css); long lists scroll
// inside their own column. It only draws a TableView; the socket layer decides what a button
// press does.

const STEPS = [
  { label: 'Trading', phases: ['TRADING', 'RIGHTS_ISSUE_OFFERS'] },
  { label: 'Reveal', phases: ['REVEAL'] },
  { label: 'Veto', phases: ['PRIVILEGES'] },
  { label: 'Suspend', phases: ['SUSPENSIONS'] },
  { label: 'Settle', phases: ['SETTLEMENT', 'GAME_OVER'] },
] as const satisfies readonly { label: string; phases: readonly TablePhase[] }[];

// Where the ad space goes (must match the breakpoints in table.css). Wide screens get a rail
// outside the table frame; mid-size desktops get one small panel under the traders. Smaller
// desktops get none: the table needs every pixel there.
const RAIL_QUERY = '(min-width: 1600px) and (min-height: 600px)';
const PANEL_QUERY = '(min-width: 1280px) and (max-width: 1599px) and (min-height: 600px)';

export interface TableHandlers {
  onBuy?: ((companyId: CompanyId) => void) | undefined;
  onSell?: ((companyId: CompanyId) => void) | undefined;
  onPass?: (() => void) | undefined;
  /**
   * The server's limits for this turn (its legal actions). When given, Buy and Sell follow them
   * instead of the table's own guess, which the dev preview uses.
   */
  limits?:
    | {
        maxBuy: Readonly<Record<CompanyId, number>>;
        maxSell: Readonly<Record<CompanyId, number>>;
      }
    | null
    | undefined;
  /** Windfall cards in your hand that can be played now; each becomes a button. */
  playableCards?: ReadonlySet<string> | undefined;
  onPlayCard?: ((cardId: string) => void) | undefined;
}

export interface TableChatFeed {
  messages: readonly ChatMessage[];
  /** Your member id; null for a spectator, who can read but not write. */
  youId: string | null;
  onSend: (text: string) => Promise<string | null>;
}

function PhaseStrip({ phase }: { phase: TablePhase }) {
  const current = STEPS.findIndex((step) => (step.phases as readonly TablePhase[]).includes(phase));
  return (
    <ol className="gt-phases" aria-label="Period steps">
      {STEPS.map((step, i) => (
        <li
          key={step.label}
          className={i === current ? 'is-now' : i < current ? 'is-done' : ''}
          aria-current={i === current ? 'step' : undefined}
        >
          {step.label}
        </li>
      ))}
    </ol>
  );
}

/** Your private per-company total, the "signal" from the spec: what your cards alone would do. */
function signals(hand: readonly CardView[]): { id: CompanyId; total: number }[] {
  const totals = new Map<CompanyId, number>();
  for (const card of hand) {
    if (card.kind === 'price')
      totals.set(card.companyId, (totals.get(card.companyId) ?? 0) + card.value);
  }
  return [...totals].map(([id, total]) => ({ id, total }));
}

function Hand({ view, handlers }: { view: TableView; handlers: TableHandlers }) {
  if (!view.hand) {
    return (
      <section className="gt-hand" aria-labelledby="hand-heading">
        <div className="gt-hand-head">
          <h2 id="hand-heading" className="gt-heading">
            Cards on the table
          </h2>
          <p className="gt-hand-note">Hands stay face down until the reveal.</p>
        </div>
        <ul className="gt-cards is-backs">
          {Array.from({ length: 10 }, (_, i) => (
            <li key={i}>
              <CardBack />
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const signalList = signals(view.hand);
  return (
    <section className="gt-hand" aria-labelledby="hand-heading">
      <div className="gt-hand-head">
        <h2 id="hand-heading" className="gt-heading">
          Your cards <small>only you see these</small>
        </h2>
        {signalList.length > 0 ? (
          <ul className="gt-signals" aria-label="What your cards add up to, per company">
            {signalList.map(({ id, total }) => (
              <li key={id} className={total > 0 ? 'is-up' : total < 0 ? 'is-down' : 'is-flat'}>
                <CompanyLogo id={id} className="gt-signal-logo" />
                <span className="sr-only">{companyConfig(id).name}</span>
                <span aria-hidden="true">{total > 0 ? '▲' : total < 0 ? '▼' : '■'}</span>
                {formatSignedRupees(total)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <ul className="gt-cards">
        {view.hand.map((card) => (
          <li key={card.id}>
            {handlers.playableCards?.has(card.id) && handlers.onPlayCard ? (
              <button
                type="button"
                className="gt-card-play"
                onClick={() => handlers.onPlayCard?.(card.id)}
              >
                <GameCard card={card} />
                <span className="gt-card-play-label">Tap to play</span>
              </button>
            ) : (
              <GameCard card={card} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A round icon button in the black bar, with its name for screen readers and as a tooltip. */
function BarButton({
  label,
  onClick,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="gt-icon-btn"
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}

/** The market tape: every public move, newest first, stamped with the game clock. */
function Tape({ view }: { view: TableView }) {
  return (
    <ol className="gt-tape gt-scroll" aria-label="Market tape entries" tabIndex={0}>
      {view.tape.map((entry) => (
        <li key={entry.id} className={`is-${entry.tone}`}>
          <time className="gt-tape-time">
            <span className="sr-only">At </span>
            {formatClock(entry.atSeconds)}
          </time>
          <span>{entry.text}</span>
        </li>
      ))}
    </ol>
  );
}

export function GameTable({
  view,
  handlers = {},
  chat,
  showAds = true,
  notice,
  children,
}: {
  view: TableView;
  handlers?: TableHandlers;
  /** The table chat; leave out to hide the chat panel. */
  chat?: TableChatFeed;
  /** False for paid tiers: no ad space at all. */
  showAds?: boolean;
  /** A banner over the board: reconnecting, a bot playing for you, a decision waiting. */
  notice?: ReactNode;
  /** Extra dialogs the live game opens (trades, decisions, game over). */
  children?: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const details = useRoomDetails();
  const sound = useSoundSwitch();
  const fullscreen = useFullscreen(page);
  const [dialog, setDialog] = useState<'history' | 'rules' | null>(null);
  const [feedTab, setFeedTab] = useState<'tape' | 'chat'>('tape');
  // Only the ad slot that is on screen is rendered, so a hidden one never loads an ad.
  const railAd = useMediaQuery(RAIL_QUERY) && showAds;
  const panelAd = useMediaQuery(PANEL_QUERY) && showAds;

  const names = new Map(view.traders.map((t) => [t.id, t.name]));
  const nameOf = (id: string) => names.get(id) ?? 'A trader';
  const you = view.traders.find((t) => t.id === view.youId) ?? null;
  const yourTurn =
    view.phase === 'TRADING' && view.turn !== null && view.turn.traderId === view.youId;
  const onTheClock = view.turn ? nameOf(view.turn.traderId) : null;
  const upNext = view.phase === 'TRADING' ? nextTraderId(view) : null;

  const actionsFor = (company: CompanyView): DeedActions => {
    if (!you)
      return { buyBlocked: 'Spectators can’t trade', sellBlocked: 'Spectators can’t trade' };
    if (!yourTurn) return { buyBlocked: 'Wait for your turn', sellBlocked: 'Wait for your turn' };
    const held = you.holdings[company.id] ?? 0;
    const { limits } = handlers;
    if (limits) {
      const canBuy = (new Map(Object.entries(limits.maxBuy)).get(company.id) ?? 0) >= LOT_SIZE;
      const canSell = (new Map(Object.entries(limits.maxSell)).get(company.id) ?? 0) >= LOT_SIZE;
      return {
        buyBlocked: canBuy
          ? null
          : company.price === 0
            ? 'Insolvent: no trading this period'
            : company.bankShares < LOT_SIZE
              ? 'The bank has no shares left'
              : 'Not enough cash for 1,000 shares',
        sellBlocked: canSell
          ? null
          : company.price === 0
            ? 'Insolvent: no trading this period'
            : 'You hold none',
        onBuy: handlers.onBuy ? () => handlers.onBuy?.(company.id) : undefined,
        onSell: handlers.onSell ? () => handlers.onSell?.(company.id) : undefined,
      };
    }
    return {
      buyBlocked:
        company.bankShares < LOT_SIZE
          ? 'The bank has no shares left'
          : you.cash < company.price * LOT_SIZE
            ? 'Not enough cash for 1,000 shares'
            : null,
      sellBlocked: held < LOT_SIZE ? 'You hold none' : null,
      onBuy: handlers.onBuy ? () => handlers.onBuy?.(company.id) : undefined,
      onSell: handlers.onSell ? () => handlers.onSell?.(company.id) : undefined,
    };
  };

  const shareValue = you
    ? view.companies.reduce((sum, c) => sum + (you.holdings[c.id] ?? 0) * c.price, 0)
    : 0;
  const yourRoles = you
    ? view.companies.flatMap((c): { id: CompanyId; role: RoleKind }[] =>
        c.chairmanId === you.id
          ? [{ id: c.id, role: 'chairman' }]
          : c.directorId === you.id
            ? [{ id: c.id, role: 'director' }]
            : [],
      )
    : [];
  const next = upNext === view.youId ? 'you’re next' : upNext ? `${nameOf(upNext)} next` : null;
  const status = yourTurn
    ? 'Your turn: buy, sell, play a windfall or pass.'
    : onTheClock
      ? `${onTheClock} is on the clock${next ? ` · ${next}` : ''}.`
      : 'Waiting for the next step.';
  const watching = view.spectators.length;

  return (
    <div ref={page} className="gt-page">
      <div className={`gt ${details.open ? 'is-details-open' : ''}`}>
        <header className="gt-head">
          <div className="gt-details" id="room-details" inert={!details.open}>
            <div className="gt-details-inner">
              <p className="gt-mast-name">Market Extra!</p>
              <p className="gt-dateline">
                <span>Room {view.code}</span>
                <span>
                  Period {view.period} of {view.periods}
                </span>
                {view.phase === 'TRADING' ? <span>Round {view.round} of 3</span> : null}
                <span>{view.traders.length} traders</span>
                <span>Game time {formatClock(view.gameSeconds)}</span>
                <span>Play money</span>
              </p>
              {watching > 0 ? (
                <p className="gt-watching">Watching: {view.spectators.join(', ')}</p>
              ) : null}
              {you ? (
                <div className="gt-welcome">
                  <dl className="gt-welcome-sums">
                    <div>
                      <dt>Cash</dt>
                      <dd>{formatRupees(you.cash)}</dd>
                    </div>
                    <div>
                      <dt>Shares</dt>
                      <dd>{formatRupees(shareValue)}</dd>
                    </div>
                    <div>
                      <dt>Net worth</dt>
                      <dd>{formatRupees(you.netWorth)}</dd>
                    </div>
                  </dl>
                  {yourRoles.length > 0 ? (
                    <ul className="gt-welcome-roles" aria-label="Your privileges">
                      {yourRoles.map(({ id, role }) => (
                        <li key={id}>
                          <RoleRosette role={role} companyId={id} />
                          <span className="sr-only"> of {companyConfig(id).name}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : (
                <p className="gt-welcome-note">
                  You’re watching. Prices and every move are public; cards stay hidden.
                </p>
              )}
            </div>
          </div>

          <div className="gt-bar">
            <Link href="/" className="gt-home">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Leave the table and go </span>Home
            </Link>
            <p className="gt-bar-brand" aria-hidden={details.open}>
              Market Extra!
            </p>
            <p className="gt-bar-meta">
              <span>{view.code}</span>
              <span>
                P{view.period}/{view.periods}
                <span className="sr-only"> (period)</span>
              </span>
              {view.phase === 'TRADING' ? (
                <span>
                  R{view.round}/3<span className="sr-only"> (round)</span>
                </span>
              ) : null}
              <time className="gt-bar-clock" title="Game time">
                <span className="sr-only">Game time </span>
                {formatClock(view.gameSeconds)}
              </time>
              {watching > 0 ? (
                <span className="gt-bar-watch" title={`Watching: ${view.spectators.join(', ')}`}>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  {watching}
                  <span className="sr-only"> watching</span>
                </span>
              ) : null}
            </p>
            <PhaseStrip phase={view.phase} />
            <p className={`gt-status ${yourTurn ? 'is-yours' : ''}`} role="status">
              {status}
            </p>
            {you ? (
              <dl className="gt-bar-money">
                <div>
                  <dt>Cash</dt>
                  <dd>{formatRupees(you.cash)}</dd>
                </div>
                <div>
                  <dt>Worth</dt>
                  <dd>{formatRupees(you.netWorth)}</dd>
                </div>
              </dl>
            ) : null}
            {you ? (
              <button
                type="button"
                className="gt-pass"
                disabled={!yourTurn}
                title={yourTurn ? 'Skip this transaction' : 'Wait for your turn'}
                onClick={handlers.onPass}
              >
                Pass
              </button>
            ) : null}
            <div className="gt-bar-tools">
              <BarButton
                label="Price history"
                onClick={() => {
                  setDialog('history');
                }}
              >
                <ChartLine className="h-4 w-4" aria-hidden="true" />
              </BarButton>
              <BarButton
                label="Quick rules"
                onClick={() => {
                  setDialog('rules');
                }}
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
              </BarButton>
              <BarButton label="Sound off" pressed={sound.muted} onClick={sound.toggle}>
                {sound.muted ? (
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
              </BarButton>
              {fullscreen.supported ? (
                <BarButton
                  label="Full screen"
                  pressed={fullscreen.active}
                  onClick={fullscreen.toggle}
                >
                  {fullscreen.active ? (
                    <Minimize className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Maximize className="h-4 w-4" aria-hidden="true" />
                  )}
                </BarButton>
              ) : null}
              <button
                type="button"
                className="gt-icon-btn gt-toggle"
                title="Room details"
                aria-expanded={details.open}
                aria-controls="room-details"
                onClick={details.toggle}
              >
                <span className="sr-only">Room details</span>
                <ChevronDown className="gt-toggle-icon h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        {notice ? (
          <div className="gt-notice" role="status">
            {notice}
          </div>
        ) : null}

        <div className="gt-cols">
          <section className="gt-col gt-col-traders" aria-labelledby="traders-heading">
            <div className="gt-col-head">
              <h2 id="traders-heading" className="gt-heading">
                Traders <small>in turn order</small>
              </h2>
              <NoteKey />
            </div>
            <ol className="gt-traders gt-scroll">
              {view.traders.map((trader) => (
                <TraderRow
                  key={trader.id}
                  trader={trader}
                  isYou={trader.id === view.youId}
                  clock={view.turn?.traderId === trader.id ? view.turn : null}
                  companies={view.companies}
                />
              ))}
            </ol>
            {panelAd ? <AdSlot size="panel" /> : null}
          </section>

          <section className="gt-col gt-col-board" aria-labelledby="board-heading">
            <h2 id="board-heading" className="sr-only">
              The Big Board
            </h2>
            <div className="gt-board">
              {view.companies.map((company) => (
                <DeedTile
                  key={company.id}
                  company={company}
                  nameOf={nameOf}
                  actions={actionsFor(company)}
                />
              ))}
            </div>
          </section>

          {/* The feed: tape above chat on wide screens; one at a time (tabs) on smaller ones. */}
          <div className={`gt-col gt-col-feed ${chat ? `has-chat is-tab-${feedTab}` : ''}`}>
            {chat ? (
              <div className="gt-feed-tabs" role="group" aria-label="Show">
                {(['tape', 'chat'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={feedTab === tab}
                    onClick={() => {
                      setFeedTab(tab);
                    }}
                  >
                    {tab === 'tape' ? 'Market tape' : `Chat (${String(chat.messages.length)})`}
                  </button>
                ))}
              </div>
            ) : null}
            <section className="gt-feed-tape" aria-labelledby="tape-heading">
              <h2 id="tape-heading" className="gt-heading gt-feed-heading">
                Market tape <small>game time</small>
              </h2>
              <Tape view={view} />
            </section>
            {chat ? (
              <section className="gt-feed-chat" aria-labelledby="chat-heading">
                <h2 id="chat-heading" className="gt-heading gt-feed-heading">
                  Table chat
                </h2>
                <TableChat messages={chat.messages} youId={chat.youId} onSend={chat.onSend} />
              </section>
            ) : null}
            <p className="gt-credit">Icons: game-icons.net (CC BY 3.0)</p>
          </div>

          <div className="gt-col-hand">
            <Hand view={view} handlers={handlers} />
          </div>
        </div>

        {you ? (
          <div className="gt-bottom-bar">
            <span>
              Cash <b>{formatRupees(you.cash)}</b>
            </span>
            <span>
              Worth <b>{formatRupees(you.netWorth)}</b>
            </span>
            <span className={yourTurn ? 'is-yours' : ''}>
              {yourTurn ? 'Your turn' : onTheClock ? `${onTheClock}’s turn` : 'Waiting'}
            </span>
          </div>
        ) : null}

        {/* Modal pop-ups live in the browser's top layer, so the frame's overflow can't clip
            them, and they still inherit the table's colours from here. */}
        <TableDialog
          open={dialog === 'history'}
          onClose={() => {
            setDialog(null);
          }}
          title="Price history"
          wide
        >
          <PriceHistory companies={view.companies} periods={view.periods} />
        </TableDialog>
        <TableDialog
          open={dialog === 'rules'}
          onClose={() => {
            setDialog(null);
          }}
          title="Quick rules"
        >
          <RulesCard />
          <AskRules atTable className="mt-4" />
        </TableDialog>
        {children}
      </div>

      {railAd ? <AdSlot size="rail" /> : null}
    </div>
  );
}

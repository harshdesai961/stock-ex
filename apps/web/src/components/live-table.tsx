'use client';

import { LOT_SIZE, type CompanyId, type LegalActions } from '@stock-ex/engine';
import type {
  Ack,
  ChatMessage,
  GameAction,
  GameDecision,
  GameMoveResult,
  RematchMode,
  RoomJoined,
  RoomView,
} from '@stock-ex/shared';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { gameSocket } from '@/lib/game-socket';
import { tableViewOf, type GameTableStore } from '@/lib/game-store';
import { MoveSender, type Move, type MoveOutcome } from '@/lib/move-sender';
import { GameTable, type TableChatFeed } from './table/game-table';
import { GameOverDialog } from './table/game-over';
import { DecisionDialog, WindfallDialog, type Decision } from './table/move-dialogs';
import { TradeDialog, type TradeRequest } from './table/trade-dialog';

// The game screen on a real game (docs/WEB_APP_PLAN.md 4.3). It draws what the store holds and
// turns clicks into intents; the server decides every outcome.

const REPLY_MS = 8000;

function emit(move: Move): Promise<Ack<GameMoveResult>> {
  const socket = gameSocket().timeout(REPLY_MS);
  return (
    move.event === 'game:action'
      ? socket.emitWithAck('game:action', move.payload)
      : socket.emitWithAck('game:decision', move.payload)
  ) as Promise<Ack<GameMoveResult>>;
}

function isDecision(legal: LegalActions): legal is Decision {
  return (
    legal.kind === 'RIGHTS_OFFER' || legal.kind === 'PRIVILEGES' || legal.kind === 'SUSPENSION'
  );
}

const limitOf = (limits: Readonly<Record<CompanyId, number>>, id: CompanyId) =>
  new Map(Object.entries(limits)).get(id) ?? 0;

export function LiveTable({
  code,
  room,
  you,
  store,
  offline,
  rejoined,
  chat,
}: {
  code: string;
  room: RoomView;
  you: RoomJoined['you'];
  store: GameTableStore;
  offline: boolean;
  /** Counts successful (re)joins: a move lost in a disconnect is resent after each. */
  rejoined: number;
  chat: readonly ChatMessage[];
}) {
  const state = useStore(store);
  const moves = useRef<MoveSender | null>(null);
  moves.current ??= new MoveSender(emit);
  const [, setTick] = useState(0);
  const [message, setMessage] = useState('');
  const [trade, setTrade] = useState<TradeRequest | null>(null);
  const [windfallId, setWindfallId] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);

  // The countdown ring and the game clock move once a second.
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  // Back in the room after a drop: a move still waiting for its reply goes again, same id.
  useEffect(() => {
    if (rejoined > 1) void moves.current?.resend().then(report);
  }, [rejoined]);

  function report(outcome: MoveOutcome) {
    setMessage(outcome.kind === 'done' ? '' : outcome.message);
  }

  const view = tableViewOf(state, code, room);
  const game = state.message;
  if (!view || !game) {
    return (
      <div className="gt-loading" role="status">
        Setting up the table…
      </div>
    );
  }

  const { legal, version, phase } = game.view;
  const youId = game.view.viewerId;
  const me = view.traders.find((t) => t.id === youId);
  const names = new Map(view.traders.map((t) => [t.id, t.name]));
  const nameOf = (id: string) => names.get(id) ?? 'A trader';
  const host = [...room.seats, ...room.spectators].find((m) => m?.isHost);
  const afk = youId !== null && new Map(Object.entries(game.control)).get(youId) === 'afk';
  const decision = isDecision(legal) ? legal : null;
  const decisionKey = decision ? `${decision.kind}-${String(version)}` : null;
  const overKey = phase.kind === 'GAME_OVER' ? `over-${String(version)}` : null;
  const timerForYou =
    game.timer && youId !== null && game.timer.playerIds.includes(youId) ? game.timer : null;
  const secondsLeft = timerForYou
    ? Math.max(0, Math.ceil((timerForYou.deadline - state.serverNow()) / 1000))
    : null;

  const play = (action: GameAction['action']) => {
    setTrade(null);
    setWindfallId(null);
    void moves.current?.send('game:action', version, action).then(report);
  };
  const decide = (action: GameDecision['action']) => {
    void moves.current?.send('game:decision', version, action).then(report);
  };

  const openTrade = (side: 'BUY' | 'SELL', companyId: CompanyId) => {
    const company = view.companies.find((c) => c.id === companyId);
    if (legal.kind !== 'TRADE' || !company || !me) return;
    const maxQty = limitOf(side === 'BUY' ? legal.maxBuy : legal.maxSell, companyId);
    if (maxQty < LOT_SIZE) return;
    setTrade({
      side,
      company,
      maxQty,
      holding: new Map(Object.entries(me.holdings)).get(companyId) ?? 0,
      cash: me.cash,
    });
  };

  const takeBack = async () => {
    const reply = (await gameSocket()
      .timeout(REPLY_MS)
      .emitWithAck('game:takeBackControl', {})
      .catch(() => null)) as Ack<null> | null;
    setMessage(reply?.ok ? '' : (reply?.error.message ?? 'Couldn’t reach the server. Try again.'));
  };

  const rematch = async (mode: RematchMode) => {
    const reply = (await gameSocket()
      .timeout(REPLY_MS)
      .emitWithAck('room:rematch', { mode })
      .catch(() => null)) as Ack<null> | null;
    if (!reply?.ok) setMessage(reply?.error.message ?? 'Couldn’t reach the server. Try again.');
  };

  const chatFeed: TableChatFeed = {
    messages: chat,
    youId: you.role === 'player' ? you.memberId : null,
    onSend: async (text) => {
      const reply = (await gameSocket()
        .timeout(REPLY_MS)
        .emitWithAck('chat:send', { text })
        .catch(() => null)) as Ack<ChatMessage> | null;
      return reply?.ok ? null : (reply?.error.message ?? 'Couldn’t send. Try again.');
    },
  };

  const notices = [
    offline ? <p key="offline">Connection lost. Reconnecting… your seat is kept for you.</p> : null,
    afk ? (
      <p key="afk">
        A bot is playing for you.{' '}
        <button type="button" className="gt-btn is-small" onClick={() => void takeBack()}>
          Take back control
        </button>
      </p>
    ) : null,
    decision && hidden === decisionKey ? (
      <p key="decide">
        A decision is waiting for you.{' '}
        <button
          type="button"
          className="gt-btn is-small"
          onClick={() => {
            setHidden(null);
          }}
        >
          Decide now
        </button>
      </p>
    ) : null,
    overKey && hidden === overKey ? (
      <p key="over">
        The game is over.{' '}
        <button
          type="button"
          className="gt-btn is-small"
          onClick={() => {
            setHidden(null);
          }}
        >
          Show results
        </button>
      </p>
    ) : null,
    message ? <p key="message">{message}</p> : null,
  ].filter(Boolean);

  return (
    <GameTable
      view={view}
      chat={chatFeed}
      notice={notices.length > 0 ? notices : null}
      handlers={{
        limits: legal.kind === 'TRADE' ? { maxBuy: legal.maxBuy, maxSell: legal.maxSell } : null,
        onBuy: (id) => {
          openTrade('BUY', id);
        },
        onSell: (id) => {
          openTrade('SELL', id);
        },
        onPass: () => {
          play({ type: 'PASS' });
        },
        playableCards:
          legal.kind === 'TRADE' ? new Set(legal.windfalls.map((w) => w.cardId)) : undefined,
        onPlayCard: setWindfallId,
      }}
    >
      <TradeDialog
        request={trade}
        onClose={() => {
          setTrade(null);
        }}
        onConfirm={(qty) => {
          if (trade) play({ type: trade.side, companyId: trade.company.id, qty });
        }}
      />
      <WindfallDialog
        windfall={
          legal.kind === 'TRADE'
            ? (legal.windfalls.find((w) => w.cardId === windfallId) ?? null)
            : null
        }
        onClose={() => {
          setWindfallId(null);
        }}
        onPlay={play}
      />
      <DecisionDialog
        decision={decision}
        version={version}
        open={decision !== null && hidden !== decisionKey}
        secondsLeft={secondsLeft}
        onClose={() => {
          setHidden(decisionKey);
        }}
        onDecide={decide}
      />
      {phase.kind === 'GAME_OVER' ? (
        <GameOverDialog
          open={hidden !== overKey}
          results={phase.results}
          nameOf={nameOf}
          seed={game.view.seed}
          youId={youId}
          isHost={host?.memberId === you.memberId}
          hostName={host?.name ?? 'the host'}
          saved={
            youId !== null &&
            room.seats.some((m) => m?.memberId === you.memberId && m.kind === 'user')
          }
          onRematch={(mode) => void rematch(mode)}
          onClose={() => {
            setHidden(overKey);
          }}
        />
      ) : null}
    </GameTable>
  );
}

'use client';

import type { ChatMessage } from '@stock-ex/shared';
import { useEffect, useState } from 'react';
import { SAMPLE_CHAT, SAMPLE_TABLE } from '@/lib/table-sample';
import type { TableView } from '@/lib/table-view';
import { GameTable } from './game-table';

const TURN_SECONDS = 45;

/**
 * Dev-only playground for the game table: switch between player and spectator, move the turn,
 * and watch the countdown run into its blinking last ten seconds. Sample data only.
 */
export function TablePreview() {
  const [viewer, setViewer] = useState<'player' | 'spectator'>('player');
  const [turnId, setTurnId] = useState(SAMPLE_TABLE.turn?.traderId ?? 'ravi');
  const [secondsLeft, setSecondsLeft] = useState(TURN_SECONDS);
  const [pressed, setPressed] = useState('Nothing pressed yet.');
  const [showControls, setShowControls] = useState(false);
  const [gameSeconds, setGameSeconds] = useState(SAMPLE_TABLE.gameSeconds);
  const [messages, setMessages] = useState<readonly ChatMessage[]>(SAMPLE_CHAT);
  const [showAds, setShowAds] = useState(true);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s <= 0 ? TURN_SECONDS : s - 1));
      setGameSeconds((s) => s + 1);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const view: TableView = {
    ...SAMPLE_TABLE,
    turn: { traderId: turnId, secondsLeft, totalSeconds: TURN_SECONDS },
    youId: viewer === 'player' ? SAMPLE_TABLE.youId : null,
    hand: viewer === 'player' ? SAMPLE_TABLE.hand : null,
    gameSeconds,
  };

  return (
    <>
      {/* Floats over the table so the table itself can fill the window, as the real game will. */}
      <div className="fixed bottom-3 left-16 z-50 max-w-xs rounded-2xl bg-ink-800 p-3 text-sm text-ink-100 shadow-xl">
        <button
          type="button"
          className="font-bold"
          aria-expanded={showControls}
          onClick={() => {
            setShowControls((value) => !value);
          }}
        >
          Preview controls
        </button>
        {showControls ? (
          <form className="mt-3 flex flex-wrap items-end gap-3" aria-label="Preview controls">
            <label className="grid gap-1">
              Viewer
              <select
                className="rounded-lg bg-ink-950 px-2 py-1"
                value={viewer}
                onChange={(e) => {
                  setViewer(e.target.value === 'spectator' ? 'spectator' : 'player');
                }}
              >
                <option value="player">Asha (player)</option>
                <option value="spectator">Spectator</option>
              </select>
            </label>
            <label className="grid gap-1">
              Whose turn
              <select
                className="rounded-lg bg-ink-950 px-2 py-1"
                value={turnId}
                onChange={(e) => {
                  setTurnId(e.target.value);
                  setSecondsLeft(TURN_SECONDS);
                }}
              >
                {SAMPLE_TABLE.traders.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn-game btn-ghost px-4 py-2"
              onClick={() => {
                setSecondsLeft(12);
              }}
            >
              Jump to 12 seconds left
            </button>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showAds}
                onChange={(e) => {
                  setShowAds(e.target.checked);
                }}
              />
              Ad space (off = paid tier)
            </label>
            <p role="status" className="basis-full">
              {pressed}
            </p>
          </form>
        ) : null}
      </div>

      <GameTable
        view={view}
        showAds={showAds}
        chat={{
          messages,
          youId: viewer === 'player' ? SAMPLE_TABLE.youId : null,
          onSend: (text) => {
            // Preview only: the socket layer sends it for real and stamps the server time.
            setMessages((list) => [
              ...list,
              {
                id: `local-${String(list.length)}`,
                memberId: 'asha',
                name: 'Asha',
                text,
                sentAt: Date.now(),
              },
            ]);
            return Promise.resolve(null);
          },
        }}
        handlers={{
          onBuy: (id) => {
            setPressed(`Buy pressed for ${id}. The trade dialog comes next.`);
          },
          onSell: (id) => {
            setPressed(`Sell pressed for ${id}. The trade dialog comes next.`);
          },
          onPass: () => {
            setPressed('Pass pressed.');
          },
        }}
      />
    </>
  );
}

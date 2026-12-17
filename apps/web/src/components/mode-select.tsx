'use client';

import {
  MAX_SEATS,
  MIN_SEATS,
  NICKNAME_MAX,
  nicknameSchema,
  type Ack,
  type BotLevel,
  type RoomJoined,
} from '@stock-ex/shared';
import { useRouter } from 'next/navigation';
import { useId, useState, useSyncExternalStore, type SyntheticEvent } from 'react';
import { useAiEnabled } from '@/lib/ai-api';
import { connectGameSocket, rememberNickname, savedNickname } from '@/lib/game-socket';

// Mode select (spec 10, screen 3): Bots now; Casual and Ranked later (W4). Start Game makes a
// private room, seats the bots and opens the market, using the same events the lobby uses
// (W6), then goes straight to the table (W3).

const TABS = [
  { id: 'bots', label: 'Bots', ready: true },
  { id: 'casual', label: 'Casual', ready: false },
  { id: 'ranked', label: 'Ranked', ready: false },
] as const;
const LEVELS: readonly { id: BotLevel; label: string; hint: string }[] = [
  { id: 'easy', label: 'Easy', hint: 'Plays it safe and slow.' },
  { id: 'medium', label: 'Medium', hint: 'Follows its cards.' },
  { id: 'hard', label: 'Hard', hint: 'Watches the whole table.' },
];
/** Offered only when the server has AI on (docs/AI_PLAN.md A9). */
const AI_LEVEL = { id: 'llm', label: 'AI', hint: 'Explains its moves.' } as const;
const REPLY_MS = 8000;
const noSubscription = () => () => undefined;

export function ModeSelect({ signedInAs }: { signedInAs?: string | undefined }) {
  const router = useRouter();
  const storedName = useSyncExternalStore(noSubscription, savedNickname, () => '');
  const [typedName, setTypedName] = useState<string | null>(null);
  const [level, setLevel] = useState<BotLevel>('medium');
  const [players, setPlayers] = useState(4);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const nameId = useId();
  const playersId = useId();
  const nickname = typedName ?? storedName;
  const aiEnabled = useAiEnabled();
  const levels = aiEnabled ? [...LEVELS, AI_LEVEL] : LEVELS;

  const start = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!signedInAs) {
      const result = nicknameSchema.safeParse(nickname);
      if (!result.success) {
        setMessage(result.error.issues[0]?.message ?? 'Pick a nickname first.');
        return;
      }
      rememberNickname(result.data);
    }
    setBusy(true);
    setMessage('Setting up the table…');
    let code: string | null = null;
    try {
      const socket = (await connectGameSocket()).timeout(REPLY_MS);
      const created = (await socket.emitWithAck('room:create', {
        settings: { maxSeats: players },
      })) as Ack<RoomJoined>;
      if (!created.ok) throw new Error(created.error.message);
      code = created.data.room.code;
      for (let i = 1; i < players; i += 1) {
        const added = (await socket.emitWithAck('room:addBot', { level })) as Ack<null>;
        if (!added.ok) throw new Error(added.error.message);
      }
      const started = (await socket.emitWithAck('room:start', {})) as Ack<null>;
      if (!started.ok) throw new Error(started.error.message);
      router.push(`/room/${code}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Something went wrong.';
      // A room that was made is still yours: go to its lobby and start from there.
      if (code) router.push(`/room/${code}`);
      else {
        setMessage(reason);
        setBusy(false);
      }
    }
  };

  return (
    <div className="panel mx-auto max-w-xl p-6">
      <h1 className="text-3xl font-bold">Choose a game</h1>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Game mode">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={tab.id === 'bots'}
            aria-disabled={!tab.ready}
            title={tab.ready ? undefined : 'Coming soon'}
            className={`btn-game px-4 py-2 ${tab.id === 'bots' ? 'btn-primary' : 'btn-ghost opacity-60'}`}
          >
            {tab.label}
            {tab.ready ? null : <span className="ml-1 text-xs">(coming soon)</span>}
          </button>
        ))}
      </div>

      <form onSubmit={(event) => void start(event)} className="mt-6 space-y-5">
        {signedInAs ? (
          <p className="text-sm">
            Playing as <strong className="break-all">{signedInAs}</strong>
          </p>
        ) : (
          <div>
            <label htmlFor={nameId} className="block text-sm font-medium">
              Your nickname
            </label>
            <input
              id={nameId}
              value={nickname}
              maxLength={NICKNAME_MAX}
              autoComplete="off"
              placeholder="e.g. BullRun"
              onChange={(event) => {
                setTypedName(event.target.value);
              }}
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 placeholder:text-ink-300"
            />
          </div>
        )}

        <fieldset>
          <legend className="text-sm font-medium">Bot level</legend>
          <div
            className={`mt-1 grid gap-2 ${aiEnabled ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}
          >
            {levels.map((option) => (
              <label
                key={option.id}
                className={`min-w-0 cursor-pointer rounded-lg border px-2 py-2 text-center sm:px-3 ${level === option.id ? 'border-accent-400 bg-ink-800' : 'border-ink-700'}`}
              >
                <input
                  type="radio"
                  name="level"
                  value={option.id}
                  checked={level === option.id}
                  onChange={() => {
                    setLevel(option.id);
                  }}
                  className="sr-only"
                />
                <span className="block font-bold">{option.label}</span>
                <span className="block text-xs text-ink-300">{option.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor={playersId} className="block text-sm font-medium">
            Players, including you: <b>{players}</b>
          </label>
          <input
            id={playersId}
            type="range"
            min={MIN_SEATS}
            max={MAX_SEATS}
            value={players}
            onChange={(event) => {
              setPlayers(Number(event.target.value));
            }}
            className="mt-1 w-full accent-accent-400"
          />
        </div>

        <button
          type="submit"
          aria-disabled={busy}
          className="btn-game btn-primary w-full py-3 text-lg"
        >
          {busy ? 'Starting…' : 'Start Game'}
        </button>
      </form>

      <p role="status" className="mt-3 min-h-6 text-sm text-accent-400">
        {message}
      </p>
    </div>
  );
}

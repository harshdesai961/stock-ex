'use client';

import type { ReplayData } from '@stock-ex/shared';
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useMemo, useState } from 'react';
import { buildReplay, captionAt, tableAt } from '@/lib/replay';
import { GameTable } from './table/game-table';

const STEP_MS = 900;

/**
 * The replay viewer (spec 10 screen 9, docs/PERSISTENCE_PLAN.md 5.2): the game table as it was
 * after any step, with a scrubber, play and pause, and a choice of whose cards to show.
 */
export function ReplayViewer({ data }: { data: ReplayData }) {
  const id = useId();
  const replay = useMemo(() => buildReplay(data), [data]);
  const last = replay ? replay.states.length - 1 : 0;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [viewer, setViewer] = useState<string | null>(data.players.find((p) => p.you)?.id ?? null);

  // Playing stops by itself at the last step: no state to reset, so no extra render.
  const running = playing && step < last;
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => {
      setStep((s) => Math.min(last, s + 1));
    }, STEP_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [running, step, last]);

  if (!replay) {
    return (
      <main id="main" className="mx-auto max-w-2xl px-4 py-10">
        <h1 className="text-2xl text-sand-300">This replay can’t be shown</h1>
        <p className="mt-2 text-ink-300">
          The game’s moves no longer replay with the current rules. Its results are still in your
          history.
        </p>
        <Link href={`/history/${data.gameId}`} className="btn-game btn-ghost mt-4 px-4 py-2">
          Back to the results
        </Link>
      </main>
    );
  }

  const view = tableAt(replay, step, viewer);
  const caption = captionAt(replay, step, viewer);
  const go = (to: number) => {
    setPlaying(false);
    setStep(Math.max(0, Math.min(last, to)));
  };

  const controls = (
    <section aria-label="Replay controls" className="flex flex-wrap items-center gap-2 text-sm">
      <Link href={`/history/${data.gameId}`} className="btn-game btn-ghost px-3 py-1.5">
        Results
      </Link>
      <button
        type="button"
        className="gt-icon-btn is-dark"
        onClick={() => {
          go(0);
        }}
        aria-label="Start"
      >
        <ChevronFirst className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="gt-icon-btn is-dark"
        onClick={() => {
          go(step - 1);
        }}
        aria-label="Back one step"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="gt-icon-btn is-dark"
        aria-pressed={running}
        aria-label={running ? 'Pause' : 'Play'}
        onClick={() => {
          if (running) {
            setPlaying(false);
            return;
          }
          if (step >= last) setStep(0);
          setPlaying(true);
        }}
      >
        {running ? (
          <Pause className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Play className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        className="gt-icon-btn is-dark"
        onClick={() => {
          go(step + 1);
        }}
        aria-label="Forward one step"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="gt-icon-btn is-dark"
        onClick={() => {
          go(last);
        }}
        aria-label="End"
      >
        <ChevronLast className="h-4 w-4" aria-hidden="true" />
      </button>
      <label htmlFor={`${id}-step`} className="sr-only">
        Step
      </label>
      <input
        id={`${id}-step`}
        type="range"
        min={0}
        max={last}
        value={step}
        aria-valuetext={`Step ${String(step)} of ${String(last)}`}
        className="w-40 accent-accent-400 sm:w-64"
        onChange={(e) => {
          go(Number(e.target.value));
        }}
      />
      <span className="tabular-nums">
        {step} / {last}
      </span>
      <label className="flex items-center gap-1">
        Cards of
        <select
          className="rounded-lg bg-ink-950 px-2 py-1 text-ink-100"
          value={viewer ?? ''}
          onChange={(e) => {
            setViewer(e.target.value === '' ? null : e.target.value);
          }}
        >
          <option value="">Nobody (watching)</option>
          {data.players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.you ? `${p.name} (you)` : p.name}
            </option>
          ))}
        </select>
      </label>
      <p role="status" aria-live="polite" className="basis-full">
        {caption}
      </p>
    </section>
  );

  return <GameTable view={view} showAds={false} notice={controls} />;
}

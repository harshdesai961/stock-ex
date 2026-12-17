'use client';

import { RULES_QUESTION_MAX, type RulesAnswer } from '@stock-ex/shared';
import { MessageCircleQuestion } from 'lucide-react';
import { useId, useState, type SyntheticEvent } from 'react';
import { askRules, useAiEnabled } from '@/lib/ai-api';

// "Ask the rules" (spec 9.3, docs/AI_PLAN.md A11): answers come only from our rules text, each
// with the sections it used. Shown only when the server has AI on. Everything here is rendered
// as React text; model output is never treated as HTML.

/** On the manual itself, cited sections are anchors; at the table they open the manual in a new tab. */
export function AskRules({
  atTable = false,
  className = '',
}: {
  atTable?: boolean;
  className?: string;
}) {
  const enabled = useAiEnabled();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<RulesAnswer | null>(null);
  const [message, setMessage] = useState('');
  const inputId = useId();
  const hintId = useId();

  if (!enabled) return null;

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const text = question.trim();
    if (busy) return;
    if (text.length < 3) {
      setMessage('Ask a question of at least 3 characters.');
      return;
    }
    setBusy(true);
    setMessage('Looking it up…');
    const result = await askRules(text);
    setBusy(false);
    if (result.ok) {
      setAnswer(result.answer);
      setMessage('');
    } else {
      setMessage(result.message);
    }
  };

  return (
    <section className={`panel p-4 ${className}`} aria-labelledby={`${inputId}-title`}>
      <h2 id={`${inputId}-title`} className="flex items-center gap-2 text-xl uppercase">
        <MessageCircleQuestion className="h-5 w-5 text-accent-400" aria-hidden="true" />
        Ask the rules
      </h2>
      <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(e) => void submit(e)}>
        <label htmlFor={inputId} className="sr-only">
          Your rules question
        </label>
        <input
          id={inputId}
          type="text"
          className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-ink-100 placeholder:text-ink-400"
          placeholder="Can I sell shares of an insolvent company?"
          maxLength={RULES_QUESTION_MAX}
          value={question}
          aria-describedby={hintId}
          onChange={(e) => {
            setQuestion(e.target.value);
          }}
        />
        <button
          type="submit"
          className="btn-game btn-primary shrink-0 px-5 py-2 font-bold"
          aria-disabled={busy}
        >
          {busy ? 'Asking…' : 'Ask'}
        </button>
      </form>
      <p id={hintId} className="mt-2 text-xs text-ink-300">
        Answers come only from the stock-ex rules and show the sections they used. Your question is
        not stored.
      </p>
      <div aria-live="polite" className="mt-3 space-y-3">
        {message ? <p className="text-sm text-ink-300">{message}</p> : null}
        {answer ? <Answer answer={answer} atTable={atTable} /> : null}
      </div>
    </section>
  );
}

function Answer({ answer, atTable }: { answer: RulesAnswer; atTable: boolean }) {
  const lead =
    answer.mode === 'answer'
      ? answer.answer
      : answer.citations.length > 0
        ? 'These sections of the rules look closest to your question:'
        : 'Nothing in the rules matched that. Try other words, or read the manual.';
  return (
    <div className="space-y-2">
      <p className="text-ink-100">{lead}</p>
      {answer.citations.length > 0 ? (
        <ul className="space-y-2 text-sm">
          {answer.citations.map((c) => {
            const anchor = c.id.startsWith('htp:') ? c.id.slice(4) : null;
            return (
              <li key={c.id} className="rounded-lg border border-ink-700 p-2">
                {anchor ? (
                  <a
                    className="font-semibold text-accent-400 underline"
                    href={atTable ? `/how-to-play#${anchor}` : `#${anchor}`}
                    {...(atTable ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  >
                    {c.title}
                  </a>
                ) : (
                  <span className="font-semibold text-ink-100">{c.title}</span>
                )}
                <span className="mt-1 block text-ink-300">{c.snippet}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

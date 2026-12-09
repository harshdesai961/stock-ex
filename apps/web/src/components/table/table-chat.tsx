'use client';

import { CHAT_MAX_LENGTH, type ChatMessage } from '@stock-ex/shared';
import { Send, SmilePlus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { chatParts, emoteSrc, emoteToken, EMOTES } from '@/lib/emotes';

const TIME = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' });

/**
 * Table chat in the game screen's newsprint style. It only draws messages and hands text to
 * `onSend`; the socket layer sends it and returns an error message, or null when it went through.
 * Text is always plain text; ":name:" tokens show as the matching Noto emote.
 */
export function TableChat({
  messages,
  youId,
  onSend,
}: {
  messages: readonly ChatMessage[];
  /** Your member id, to mark your own messages; null for a spectator who can only read. */
  youId: string | null;
  onSend: (text: string) => Promise<string | null>;
}) {
  const ids = useId();
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);
  const log = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // Keep the newest message in view, unless you've scrolled up to read older ones.
  useEffect(() => {
    const element = log.current;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    if (nearBottom) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  const send = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    setBusy(true);
    const error = await onSend(draft.trim());
    setBusy(false);
    if (error) {
      setNote(error);
    } else {
      setDraft('');
      setNote('');
      setPicker(false);
    }
  };

  return (
    <div className="gt-chat">
      <ol ref={log} className="gt-chat-log gt-scroll" aria-label="Chat messages" tabIndex={0}>
        {messages.length === 0 ? <li className="gt-chat-empty">No messages yet.</li> : null}
        {messages.map((m) => (
          <li key={m.id} className={m.memberId === youId ? 'is-you' : ''}>
            <span className="gt-chat-meta">
              <b>{m.name}</b>{' '}
              <time dateTime={new Date(m.sentAt).toISOString()}>{TIME.format(m.sentAt)}</time>
            </span>
            <span className="gt-chat-text">
              {chatParts(m.text).map((part, i) =>
                part.kind === 'text' ? (
                  <span key={i}>{part.text}</span>
                ) : (
                  <img
                    key={i}
                    src={emoteSrc(part.name)}
                    alt={part.label}
                    title={part.label}
                    width={18}
                    height={18}
                    className="gt-chat-emote"
                  />
                ),
              )}
            </span>
          </li>
        ))}
      </ol>

      {youId ? (
        <form className="gt-chat-form" onSubmit={(e) => void send(e)}>
          {picker ? (
            <div className="gt-chat-emotes" role="group" aria-label="Emotes">
              {EMOTES.map((emote) => (
                <button
                  key={emote.name}
                  type="button"
                  onClick={() => {
                    setDraft(
                      (d) => `${d}${d && !d.endsWith(' ') ? ' ' : ''}${emoteToken(emote.name)} `,
                    );
                    input.current?.focus();
                  }}
                >
                  <img src={emoteSrc(emote.name)} alt={emote.label} width={20} height={20} />
                </button>
              ))}
            </div>
          ) : null}
          <div className="gt-chat-row">
            <button
              type="button"
              className="gt-icon-btn"
              aria-expanded={picker}
              onClick={() => {
                setPicker((p) => !p);
              }}
            >
              <SmilePlus className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Emotes</span>
            </button>
            <label htmlFor={`${ids}-msg`} className="sr-only">
              Message the table
            </label>
            <input
              ref={input}
              id={`${ids}-msg`}
              value={draft}
              maxLength={CHAT_MAX_LENGTH}
              placeholder="Say something…"
              autoComplete="off"
              onChange={(e) => {
                setDraft(e.target.value);
              }}
            />
            <button type="submit" className="gt-icon-btn is-send" disabled={busy || !draft.trim()}>
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Send</span>
            </button>
          </div>
          {note ? (
            <p className="gt-chat-note" role="alert">
              {note}
            </p>
          ) : null}
        </form>
      ) : (
        <p className="gt-chat-note">Spectators can read the chat.</p>
      )}
    </div>
  );
}

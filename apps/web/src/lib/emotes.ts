// Table emotes (Noto Emoji, Apache-2.0; SVGs in public/emotes). Chat stays plain text: an emote
// is the token ":name:", which the chat panel draws as the matching image. Anything that isn't
// a known token is shown exactly as typed.

export const EMOTES = [
  { name: 'thumbs-up', label: 'Thumbs up' },
  { name: 'face-with-tears-of-joy', label: 'Laughing' },
  { name: 'astonished-face', label: 'Shocked' },
  { name: 'clapping-hands', label: 'Clapping' },
  { name: 'loudly-crying-face', label: 'Crying' },
  { name: 'fire', label: 'Fire' },
  { name: 'ox', label: 'Bull' },
  { name: 'bear', label: 'Bear' },
  { name: 'rocket', label: 'Rocket' },
  { name: 'money-with-wings', label: 'Money flying away' },
  { name: 'chart-increasing', label: 'Chart going up' },
  { name: 'chart-decreasing', label: 'Chart going down' },
] as const;

export type EmoteName = (typeof EMOTES)[number]['name'];

const BY_NAME = new Map<string, (typeof EMOTES)[number]>(EMOTES.map((e) => [e.name, e]));

export const emoteToken = (name: EmoteName) => `:${name}:`;
export const emoteSrc = (name: EmoteName) => `/emotes/${name}.svg`;

export type ChatPart =
  { kind: 'text'; text: string } | { kind: 'emote'; name: EmoteName; label: string };

/** Splits a message into text and known emotes, in order. */
export function chatParts(message: string): ChatPart[] {
  const parts: ChatPart[] = [];
  let rest = message;
  for (;;) {
    const match = /:([a-z-]+):/.exec(rest);
    if (!match) break;
    const emote = BY_NAME.get(match[1] ?? '');
    const end = match.index + match[0].length;
    if (emote) {
      if (match.index > 0) parts.push({ kind: 'text', text: rest.slice(0, match.index) });
      parts.push({ kind: 'emote', name: emote.name, label: emote.label });
      rest = rest.slice(end);
    } else {
      // Not an emote: keep the first colon as text and keep looking after it.
      parts.push({ kind: 'text', text: rest.slice(0, match.index + 1) });
      rest = rest.slice(match.index + 1);
    }
  }
  if (rest) parts.push({ kind: 'text', text: rest });
  // Merge neighbouring text pieces so the result is tidy.
  return parts.reduce<ChatPart[]>((merged, part) => {
    const last = merged.at(-1);
    if (last?.kind === 'text' && part.kind === 'text') last.text += part.text;
    else merged.push(part);
    return merged;
  }, []);
}

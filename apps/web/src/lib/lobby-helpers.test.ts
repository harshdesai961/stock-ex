import { roomSettingsSchema, type RoomMemberView, type RoomView } from '@stock-ex/shared';
import { describe, expect, it } from 'vitest';
import { chatParts, EMOTES } from './emotes';
import { roomNews } from './lobby-news';
import { SOUNDS } from './sounds';

const member = (name: string, extra: Partial<RoomMemberView> = {}): RoomMemberView => ({
  memberId: `m_${name.padEnd(12, 'x')}`,
  name,
  kind: 'guest',
  botLevel: null,
  isHost: false,
  connected: true,
  ...extra,
});

const room = (seats: (RoomMemberView | null)[], spectators: RoomMemberView[] = []): RoomView => ({
  code: 'AB2CD',
  status: 'lobby',
  startsAt: null,
  settings: roomSettingsSchema.parse({ maxSeats: 4 }),
  seats,
  spectators,
});

describe('roomNews', () => {
  const asha = member('Asha', { isHost: true });
  const ravi = member('Ravi');

  it('says nothing for the first state', () => {
    expect(roomNews(null, room([asha]))).toEqual([]);
  });

  it('reports arrivals, departures, seat changes and connection', () => {
    const before = room([asha, ravi]);
    expect(roomNews(room([asha]), before)).toEqual([{ kind: 'arrive', text: 'Ravi takes a seat' }]);
    expect(roomNews(before, room([asha]))).toEqual([
      { kind: 'leave', text: 'Ravi leaves the table' },
    ]);
    expect(roomNews(before, room([asha, null], [ravi]))).toEqual([
      { kind: 'info', text: 'Ravi steps back to watch' },
    ]);
    expect(roomNews(before, room([asha, { ...ravi, connected: false }]))).toEqual([
      { kind: 'info', text: 'Ravi lost connection' },
    ]);
  });

  it('names a new host', () => {
    const news = roomNews(room([asha, ravi]), room([null, { ...ravi, isHost: true }]));
    expect(news.map((n) => n.text)).toEqual(['Ravi is the new host', 'Asha leaves the table']);
  });
});

describe('chatParts', () => {
  it('turns known emote tokens into emotes and keeps everything else as text', () => {
    expect(chatParts('buy :rocket: now')).toEqual([
      { kind: 'text', text: 'buy ' },
      { kind: 'emote', name: 'rocket', label: 'Rocket' },
      { kind: 'text', text: ' now' },
    ]);
  });

  it('leaves unknown tokens, times and markup alone', () => {
    expect(chatParts('meet at 10:30:00 :nope: <b>x</b>')).toEqual([
      { kind: 'text', text: 'meet at 10:30:00 :nope: <b>x</b>' },
    ]);
  });

  it('handles emotes back to back', () => {
    expect(chatParts(':ox::bear:').map((p) => p.kind)).toEqual(['emote', 'emote']);
  });

  it('has an image file name for every emote', () => {
    for (const emote of EMOTES) expect(emote.name).toMatch(/^[a-z-]+$/);
  });
});

describe('SOUNDS', () => {
  it('describes every sound as a synth recipe or a local file', () => {
    for (const [name, source] of Object.entries(SOUNDS)) {
      const ok = source.kind === 'synth' || source.src.startsWith('/sounds/');
      expect(ok, name).toBe(true);
    }
  });
});

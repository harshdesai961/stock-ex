import type { RoomMemberView, RoomView } from '@stock-ex/shared';

// Turns two consecutive room states into short "breaking news" lines for the lobby ticker.
// Pure, so it is easy to test; the lobby keeps the last few lines.

export interface NewsItem {
  text: string;
  /** Lets the lobby pick a sound: someone arrived, or someone left. */
  kind: 'arrive' | 'leave' | 'info';
}

function members(room: RoomView) {
  const all = new Map<string, { member: RoomMemberView; role: 'player' | 'spectator' }>();
  for (const member of room.seats) if (member) all.set(member.memberId, { member, role: 'player' });
  for (const member of room.spectators) all.set(member.memberId, { member, role: 'spectator' });
  return all;
}

export function roomNews(previous: RoomView | null, next: RoomView): NewsItem[] {
  if (!previous) return [];
  const before = members(previous);
  const after = members(next);
  const news: NewsItem[] = [];

  for (const [id, { member, role }] of after) {
    const old = before.get(id);
    if (!old) {
      news.push({
        kind: 'arrive',
        text: role === 'player' ? `${member.name} takes a seat` : `${member.name} is watching`,
      });
      continue;
    }
    if (old.role !== role) {
      news.push({
        kind: 'info',
        text:
          role === 'player' ? `${member.name} takes a seat` : `${member.name} steps back to watch`,
      });
    }
    if (old.member.connected && !member.connected) {
      news.push({ kind: 'info', text: `${member.name} lost connection` });
    } else if (!old.member.connected && member.connected) {
      news.push({ kind: 'arrive', text: `${member.name} is back` });
    }
    if (!old.member.isHost && member.isHost) {
      news.push({ kind: 'info', text: `${member.name} is the new host` });
    }
  }
  for (const [id, { member }] of before) {
    if (!after.has(id)) news.push({ kind: 'leave', text: `${member.name} leaves the table` });
  }
  return news;
}

import type { Avatar } from '@stock-ex/shared';
import {
  Briefcase,
  Coins,
  Crown,
  Gem,
  Landmark,
  Rocket,
  TrendingDown,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import { createElement } from 'react';

// Account avatars (spec 8): a fixed set of icons × colours from @stock-ex/shared, drawn with
// Lucide icons (ISC) on theme colours. Classes only, so the strict CSP needs no inline styles.

type Icon = Avatar['icon'];
type Color = Avatar['color'];

const ICONS = new Map<Icon, LucideIcon>([
  ['bull', TrendingUp],
  ['bear', TrendingDown],
  ['coins', Coins],
  ['rocket', Rocket],
  ['crown', Crown],
  ['briefcase', Briefcase],
  ['gem', Gem],
  ['landmark', Landmark],
]);

const COLORS = new Map<Color, string>([
  ['mint', 'bg-leaf-400'],
  ['coral', 'bg-bear-400'],
  ['gold', 'bg-accent-400'],
  ['sky', 'bg-tile-blue'],
  ['orange', 'bg-tile-orange'],
  ['sand', 'bg-sand-300'],
]);

/** What a screen reader says for each icon and colour in the picker. */
export const AVATAR_ICON_LABELS = new Map<Icon, string>([
  ['bull', 'Rising chart'],
  ['bear', 'Falling chart'],
  ['coins', 'Coins'],
  ['rocket', 'Rocket'],
  ['crown', 'Crown'],
  ['briefcase', 'Briefcase'],
  ['gem', 'Gem'],
  ['landmark', 'Bank'],
]);
export const AVATAR_COLOR_LABELS = new Map<Color, string>([
  ['mint', 'Mint'],
  ['coral', 'Coral'],
  ['gold', 'Gold'],
  ['sky', 'Sky blue'],
  ['orange', 'Orange'],
  ['sand', 'Sand'],
]);

type Size = 'sm' | 'md' | 'lg';
const SIZES = new Map<Size, { box: string; icon: string }>([
  ['sm', { box: 'h-8 w-8', icon: 'h-4 w-4' }],
  ['md', { box: 'h-11 w-11', icon: 'h-6 w-6' }],
  ['lg', { box: 'h-16 w-16', icon: 'h-9 w-9' }],
]);

/** Decorative by default: the name next to it says who it is. */
export function PlayerAvatar({ avatar, size = 'md' }: { avatar: Avatar; size?: Size }) {
  const sizes = SIZES.get(size) ?? { box: 'h-11 w-11', icon: 'h-6 w-6' };
  const color = COLORS.get(avatar.color) ?? 'bg-leaf-400';
  // Icons are module-level components picked from the Map, never created during render.
  const icon = ICONS.get(avatar.icon) ?? TrendingUp;
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-ink-950 text-ink-950 ${sizes.box} ${color}`}
    >
      {createElement(icon, { className: sizes.icon, strokeWidth: 2.5 })}
    </span>
  );
}

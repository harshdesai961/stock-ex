import type { CSSProperties } from 'react';

// Table themes for the room lobby. A theme is data only: the lobby reads these values as CSS
// custom properties (--lt-*) and never branches on a theme's id. To add a theme, add one entry
// to LOBBY_THEMES; lobby-themes.test.ts checks every entry is complete and readable.

/** How player desks are drawn (styles live in globals.css under `.lobby[data-desk=...]`). */
export type DeskStyle = 'box' | 'polaroid' | 'clipping' | 'halftone';

/** Font families available to themes; each is self-hosted by next/font (lib/lobby-fonts.ts). */
export type ThemeFont = 'headline' | 'paper' | 'ticker' | 'display' | 'body';

export interface LobbyTheme {
  id: string;
  /** Shown in the theme menu. */
  name: string;
  /** The newspaper-style title across the top of the lobby. */
  masthead: string;
  colors: {
    /** The page the lobby is printed on. */
    paper: string;
    /** Desks, panels and inputs on that page. */
    surface: string;
    ink: string;
    /** Secondary text; must still meet WCAG AA (4.5:1) on `paper`. */
    muted: string;
    /** Column rules and borders. */
    rule: string;
    /** Price up (bull) and down (bear); always paired with ▲ / ▼ in the UI. */
    up: string;
    down: string;
    /** Buttons and highlights, with the text colour used on top of them. */
    accent: string;
    accentInk: string;
    mastheadBg: string;
    mastheadInk: string;
    tickerBg: string;
    tickerInk: string;
    /** The "Breaking" label in the ticker. */
    tickerFlag: string;
  };
  /** Optional texture painted over `paper` (any CSS background-image value). */
  texture?: string;
  fonts: { headline: ThemeFont; text: ThemeFont; numbers: ThemeFont };
  uppercaseHeadlines: boolean;
  /**
   * Corner radii. `page` rounds the lobby sheet and big panels, `control` rounds buttons,
   * inputs and desks. Use SITE_RADIUS to match the rest of stock-ex.
   */
  radius: { page: string; control: string };
  desk: DeskStyle;
  extras: {
    /** A "Breaking" strip of live room news under the masthead. */
    ticker: boolean;
    /** A front-page headline above the desks. */
    headline: boolean;
    /** The host's desk carries a rubber stamp instead of a text label. */
    stamp: boolean;
  };
}

const FONT_STACKS: Record<ThemeFont, string> = {
  headline: 'var(--font-headline), Impact, "Arial Narrow", sans-serif',
  paper: 'var(--font-paper), Georgia, "Times New Roman", serif',
  ticker: 'var(--font-ticker), ui-monospace, Consolas, monospace',
  display: 'var(--font-display), ui-sans-serif, system-ui, sans-serif',
  body: 'var(--font-body), ui-sans-serif, system-ui, sans-serif',
};

/** The site's own corners: panels use --radius-card, buttons .btn-game (globals.css). */
export const SITE_RADIUS = { page: '1.25rem', control: '0.85rem' } as const;

export const LOBBY_THEMES = [
  {
    // Chosen in the lobby asset rounds: red masthead, Anton, yellowed newsprint, Polaroid desks.
    id: 'tabloid',
    name: 'Extra! tabloid',
    masthead: 'Market Extra!',
    colors: {
      paper: '#f3ead0',
      surface: '#fbf6e6',
      ink: '#111111',
      muted: '#4a4a4a',
      rule: '#111111',
      up: '#12793a',
      down: '#c8102e',
      accent: '#c8102e',
      accentInk: '#ffffff',
      mastheadBg: '#c8102e',
      mastheadInk: '#ffffff',
      tickerBg: '#111111',
      tickerInk: '#ffffff',
      tickerFlag: '#ffd23f',
    },
    fonts: { headline: 'headline', text: 'paper', numbers: 'ticker' },
    uppercaseHeadlines: true,
    radius: SITE_RADIUS,
    desk: 'polaroid',
    extras: { ticker: true, headline: true, stamp: true },
  },
  {
    id: 'evening',
    name: 'Evening edition',
    masthead: 'The Trading Floor Times',
    colors: {
      paper: '#1c1b18',
      surface: '#262520',
      ink: '#ece6d6',
      muted: '#b2ab9a',
      rule: '#5a554a',
      up: '#74d384',
      down: '#ff8f80',
      accent: '#ece6d6',
      accentInk: '#1c1b18',
      mastheadBg: '#1c1b18',
      mastheadInk: '#ece6d6',
      tickerBg: '#ece6d6',
      tickerInk: '#1c1b18',
      tickerFlag: '#9a2a1f',
    },
    fonts: { headline: 'paper', text: 'paper', numbers: 'ticker' },
    uppercaseHeadlines: false,
    radius: SITE_RADIUS,
    desk: 'box',
    extras: { ticker: true, headline: true, stamp: false },
  },
  {
    // The site's own colours, for players who prefer the green board-game table.
    id: 'forest',
    name: 'Forest felt',
    masthead: 'stock-ex',
    colors: {
      paper: '#0e3b24',
      surface: '#072a19',
      ink: '#fbf8ef',
      muted: '#bcd6c3',
      rule: '#3c7a55',
      up: '#63cf70',
      down: '#ff7a6b',
      accent: '#f8c12c',
      accentInk: '#072a19',
      mastheadBg: '#072a19',
      mastheadInk: '#dccfa0',
      tickerBg: '#072a19',
      tickerInk: '#fbf8ef',
      tickerFlag: '#f8c12c',
    },
    texture: 'radial-gradient(120% 90% at 50% 0%, #22653f, transparent 70%)',
    fonts: { headline: 'display', text: 'body', numbers: 'ticker' },
    uppercaseHeadlines: true,
    radius: SITE_RADIUS,
    desk: 'box',
    extras: { ticker: false, headline: true, stamp: false },
  },
] as const satisfies readonly LobbyTheme[];

export type LobbyThemeId = (typeof LOBBY_THEMES)[number]['id'];
export const DEFAULT_LOBBY_THEME: LobbyThemeId = 'tabloid';

export function lobbyTheme(id: string | null | undefined): LobbyTheme {
  return LOBBY_THEMES.find((theme) => theme.id === id) ?? LOBBY_THEMES[0];
}

/** The theme as CSS custom properties, for the lobby's root element. */
export function themeStyle(theme: LobbyTheme): CSSProperties {
  const c = theme.colors;
  return {
    '--lt-paper': c.paper,
    '--lt-texture': theme.texture ?? 'none',
    '--lt-surface': c.surface,
    '--lt-ink': c.ink,
    '--lt-muted': c.muted,
    '--lt-rule': c.rule,
    '--lt-up': c.up,
    '--lt-down': c.down,
    '--lt-accent': c.accent,
    '--lt-accent-ink': c.accentInk,
    '--lt-mast-bg': c.mastheadBg,
    '--lt-mast-ink': c.mastheadInk,
    '--lt-ticker-bg': c.tickerBg,
    '--lt-ticker-ink': c.tickerInk,
    '--lt-ticker-flag': c.tickerFlag,
    '--lt-headline-font': FONT_STACKS[theme.fonts.headline],
    '--lt-text-font': FONT_STACKS[theme.fonts.text],
    '--lt-number-font': FONT_STACKS[theme.fonts.numbers],
    '--lt-headline-case': theme.uppercaseHeadlines ? 'uppercase' : 'none',
    '--lt-radius': theme.radius.page,
    '--lt-control-radius': theme.radius.control,
  } as CSSProperties;
}

// The player's choice is a per-browser convenience, so it lives in localStorage.
const STORAGE_KEY = 'stock-ex.lobby-theme';
const CHANGE_EVENT = 'stock-ex:lobby-theme';

export function savedLobbyThemeId(): LobbyThemeId {
  try {
    return lobbyTheme(localStorage.getItem(STORAGE_KEY)).id as LobbyThemeId;
  } catch {
    return DEFAULT_LOBBY_THEME;
  }
}

export function saveLobbyThemeId(id: LobbyThemeId) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Blocked storage: the choice lasts for this page only.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: re-read when this tab or another tab changes the theme. */
export function subscribeToLobbyTheme(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

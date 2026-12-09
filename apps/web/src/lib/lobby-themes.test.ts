import { describe, expect, it } from 'vitest';
import { DEFAULT_LOBBY_THEME, LOBBY_THEMES, lobbyTheme, themeStyle } from './lobby-themes';

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r = 0, g = 0, b = 0] = channels.map((c) =>
      c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('lobby themes', () => {
  it('has unique ids and a default that exists', () => {
    const ids = LOBBY_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_LOBBY_THEME);
  });

  it('falls back to the default for unknown or missing ids', () => {
    expect(lobbyTheme('nope').id).toBe(DEFAULT_LOBBY_THEME);
    expect(lobbyTheme(null).id).toBe(DEFAULT_LOBBY_THEME);
  });

  it('uses only plain #rrggbb colours', () => {
    for (const theme of LOBBY_THEMES) {
      for (const [name, value] of Object.entries(theme.colors)) {
        expect(value, `${theme.id}.${name}`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  // WCAG 2.2 AA: 4.5:1 for normal text. Up and down are shown as small text with ▲ / ▼.
  it.each(LOBBY_THEMES.map((t) => [t.id, t] as const))('%s keeps text readable', (_, theme) => {
    const c = theme.colors;
    const pairs: [string, string, string][] = [
      ['ink on paper', c.ink, c.paper],
      ['muted on paper', c.muted, c.paper],
      ['ink on surface', c.ink, c.surface],
      ['muted on surface', c.muted, c.surface],
      ['up on paper', c.up, c.paper],
      ['down on paper', c.down, c.paper],
      ['up on surface', c.up, c.surface],
      ['down on surface', c.down, c.surface],
      ['button text', c.accentInk, c.accent],
      ['masthead', c.mastheadInk, c.mastheadBg],
      ['ticker', c.tickerInk, c.tickerBg],
      ['ticker flag', c.tickerFlag, c.tickerBg],
    ];
    for (const [label, fg, bg] of pairs) {
      expect(contrast(fg, bg), `${theme.id}: ${label}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('turns a theme into the CSS variables the lobby reads', () => {
    const style = themeStyle(lobbyTheme('tabloid')) as Record<string, string>;
    expect(style['--lt-paper']).toBe('#f3ead0');
    expect(style['--lt-headline-case']).toBe('uppercase');
    expect(style['--lt-headline-font']).toContain('--font-headline');
    expect(style['--lt-radius']).toBe('1.25rem');
    expect(style['--lt-control-radius']).toBe('0.85rem');
    expect(Object.keys(style).every((key) => key.startsWith('--lt-'))).toBe(true);
  });
});

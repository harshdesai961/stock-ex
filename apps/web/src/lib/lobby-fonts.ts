import { Anton, IBM_Plex_Mono, Source_Serif_4 } from 'next/font/google';

// Fonts used by the lobby themes (lib/lobby-themes.ts). next/font downloads them at build time
// and serves them from our own origin, so the CSP's font-src 'self' allows them, and only pages
// that use these variables (the room page) load them. All three are SIL Open Font License.

const headline = Anton({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-headline',
  display: 'swap',
});
const paper = Source_Serif_4({ subsets: ['latin'], variable: '--font-paper', display: 'swap' });
const ticker = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['500', '700'],
  variable: '--font-ticker',
  display: 'swap',
});

/** Put on an element above the lobby so the themes' font variables resolve. */
export const lobbyFontVariables = `${headline.variable} ${paper.variable} ${ticker.variable}`;

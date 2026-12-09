// Sound effects (spec 10: CC0 sources only, with a remembered mute switch).
//
// Each sound is either made in the browser (a few tones or a noise burst, so it is our own work)
// or played from a file in public/sounds. To switch a sound to a recorded file later, such as one
// from Kenney's CC0 packs, change its entry to { kind: 'file', src: '/sounds/...' } and record
// the file in THIRD_PARTY_NOTICES.md. Nothing else needs to change.

interface Tone {
  frequency: number;
  /** Seconds after the sound starts. */
  at: number;
  duration: number;
  wave?: OscillatorType;
  volume?: number;
}

export type SoundSource =
  | { kind: 'synth'; tones: Tone[]; noise?: { at: number; duration: number; band: number }[] }
  | { kind: 'file'; src: string; volume?: number };

export type SoundName = 'arrive' | 'leave' | 'chat' | 'alert' | 'deal';

// Typed as SoundSource (not `as const`) so any entry can become a file without other changes.
export const SOUNDS: Readonly<Record<SoundName, SoundSource>> = {
  /** Someone sat down or came back. */
  arrive: {
    kind: 'synth',
    tones: [
      { frequency: 880, at: 0, duration: 0.3, volume: 0.12 },
      { frequency: 1320, at: 0.1, duration: 0.4, volume: 0.08 },
    ],
  },
  /** Someone left the table. */
  leave: {
    kind: 'synth',
    tones: [
      { frequency: 660, at: 0, duration: 0.18, wave: 'triangle', volume: 0.1 },
      { frequency: 440, at: 0.12, duration: 0.3, wave: 'triangle', volume: 0.1 },
    ],
  },
  /** A chat message from someone else. */
  chat: {
    kind: 'synth',
    tones: [{ frequency: 1500, at: 0, duration: 0.05, wave: 'square', volume: 0.04 }],
  },
  /** Something needs your attention (you were removed, the room closed). */
  alert: {
    kind: 'synth',
    tones: [
      { frequency: 523, at: 0, duration: 0.15, wave: 'triangle', volume: 0.12 },
      { frequency: 392, at: 0.14, duration: 0.35, wave: 'triangle', volume: 0.12 },
    ],
  },
  /** A card is dealt (used by the game screen). */
  deal: {
    kind: 'synth',
    tones: [],
    noise: [
      { at: 0, duration: 0.09, band: 3200 },
      { at: 0.07, duration: 0.07, band: 2600 },
    ],
  },
};

const BY_NAME = new Map<SoundName, SoundSource>(
  Object.entries(SOUNDS) as [SoundName, SoundSource][],
);

const MUTE_KEY = 'stock-ex.sound';
const CHANGE_EVENT = 'stock-ex:sound';

export function isMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === 'off';
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? 'off' : 'on');
  } catch {
    // Blocked storage: the switch lasts for this page only.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeToMute(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

let context: AudioContext | undefined;

function audio(): AudioContext | undefined {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return undefined;
  context ??= new AudioContext();
  // Browsers start audio suspended until the page has been clicked; this resumes it after that.
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  return context;
}

function playSynth(ctx: AudioContext, source: Extract<SoundSource, { kind: 'synth' }>) {
  const now = ctx.currentTime;
  for (const tone of source.tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.wave ?? 'sine';
    osc.frequency.value = tone.frequency;
    gain.gain.setValueAtTime(0.0001, now + tone.at);
    gain.gain.exponentialRampToValueAtTime(tone.volume ?? 0.1, now + tone.at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.at + tone.duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + tone.at);
    osc.stop(now + tone.at + tone.duration + 0.02);
  }
  for (const burst of source.noise ?? []) {
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * burst.duration), ctx.sampleRate);
    const length = buffer.length;
    // White noise that fades out over the burst.
    buffer.copyToChannel(
      Float32Array.from({ length }, (_, i) => (Math.random() * 2 - 1) * (1 - i / length)),
      0,
    );
    const node = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    node.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = burst.band;
    gain.gain.value = 0.2;
    node.connect(filter).connect(gain).connect(ctx.destination);
    node.start(now + burst.at);
  }
}

/** Plays a sound unless the player has muted them. Never throws. */
export function playSound(name: SoundName) {
  if (isMuted()) return;
  try {
    const source = BY_NAME.get(name);
    if (!source) return;
    if (source.kind === 'file') {
      const element = new Audio(source.src);
      element.volume = source.volume ?? 0.6;
      void element.play().catch(() => undefined);
      return;
    }
    const ctx = audio();
    if (ctx) playSynth(ctx, source);
  } catch {
    // Audio unavailable or blocked: the game works the same without it.
  }
}

'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isMuted, setMuted, subscribeToMute } from '@/lib/sounds';

/** How long the room details stay open after joining before folding into the bar. */
const DETAILS_OPEN_MS = 4_000;

/**
 * Room details start open when you arrive, then fold into the bar after a few seconds. Once you
 * open or close them yourself, they stay the way you left them. Escape folds them away.
 */
export function useRoomDetails() {
  const [open, setOpen] = useState(true);
  const touched = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!touched.current) setOpen(false);
    }, DETAILS_OPEN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        touched.current = true;
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const toggle = () => {
    touched.current = true;
    setOpen((value) => !value);
  };
  return { open, toggle };
}

/** A media query as state; false on the server and on the first render. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => {
        list.removeEventListener('change', onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

const subscribeToFullscreen = (onChange: () => void) => {
  document.addEventListener('fullscreenchange', onChange);
  return () => {
    document.removeEventListener('fullscreenchange', onChange);
  };
};

/** Full screen for one element, where the browser allows it. */
export function useFullscreen(target: React.RefObject<HTMLElement | null>) {
  const supported = useSyncExternalStore(
    subscribeToFullscreen,
    () => document.fullscreenEnabled,
    () => false,
  );
  const active = useSyncExternalStore(
    subscribeToFullscreen,
    () => document.fullscreenElement !== null,
    () => false,
  );
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void target.current?.requestFullscreen();
  };
  return { supported, active, toggle };
}

/** The site-wide sound switch (remembered in this browser). */
export function useSoundSwitch() {
  const muted = useSyncExternalStore(subscribeToMute, isMuted, () => false);
  return {
    muted,
    toggle: () => {
      setMuted(!muted);
    },
  };
}

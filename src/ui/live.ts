'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Keep a screen in sync with the server. A server-sent event means "something
 * changed, read again"; if the stream drops, the screen falls back to polling
 * until it comes back. Coming back online or back to the tab also re-reads.
 */
export function useLive(url: string | null, refresh: () => void, pollMs = 6000): boolean {
  const [connected, setConnected] = useState(false);
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });

  useEffect(() => {
    if (!url) return;
    let closed = false;
    let live = false;
    const source = new EventSource(url);
    const setLive = (value: boolean) => {
      live = value;
      if (!closed) setConnected(value);
    };
    source.addEventListener('hello', () => {
      setLive(true);
      refreshRef.current(); // catch up on anything missed while disconnected
    });
    source.onmessage = () => refreshRef.current();
    source.onerror = () => setLive(false); // EventSource retries by itself

    const poll = setInterval(() => {
      if (!live && document.visibilityState === 'visible') refreshRef.current();
    }, pollMs);
    const wake = () => {
      if (document.visibilityState === 'visible') refreshRef.current();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      closed = true;
      source.close();
      clearInterval(poll);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [url, pollMs]);

  return connected;
}

/** Re-render every `ms` so countdowns move. */
export function useTick(ms = 15000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

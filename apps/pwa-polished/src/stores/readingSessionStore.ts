import { writable } from 'svelte/store';
import type { Reading } from '../lib/planMaker/engine';

const STORAGE_KEY = 'projectbible_reading_session';

/** A plan's day being read, from tapping a passage until the day is finished. */
export interface ReadingSession {
  planId: string;
  planName: string;
  /** The day number its progress is saved under. */
  day: number;
  /** Everything the day reads, in order. */
  readings: Reading[];
  /** Which of them is being read. */
  index: number;
}

/** How the app kept it before plans could split a chapter. */
interface OldSession {
  planId: string;
  dayNumber: number;
  passageIndex?: number;
}

function createReadingSessionStore() {
  let initial: ReadingSession | null = null;
  let old: OldSession | null = null;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (Array.isArray(saved?.readings)) initial = saved;
    else if (saved?.planId) old = saved;
  } catch { /* ignore parse errors */ }

  const { subscribe, set } = writable<ReadingSession | null>(initial);
  let current = initial;

  function setSession(session: ReadingSession | null) {
    old = null;
    current = session;
    set(session);
    try {
      if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      else localStorage.removeItem(STORAGE_KEY);
    } catch { /* ignore quota errors */ }
  }

  return {
    subscribe,
    /** Start reading a day, replacing any being read. */
    setSession: (session: ReadingSession) => setSession(session),
    /** Move on to another of the day's readings. */
    setIndex: (index: number) => {
      if (current) setSession({ ...current, index });
    },
    clearSession: () => setSession(null),
    /** A session saved by the older app, once. */
    takeOld: (): OldSession | null => {
      const found = old;
      old = null;
      return found;
    },
  };
}

export const readingSessionStore = createReadingSessionStore();

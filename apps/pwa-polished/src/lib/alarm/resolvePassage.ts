/**
 * Decide what the wake alarm should read, at the moment it opens.
 *
 * Resolved on the device rather than baked into the push on purpose: a chapter
 * you finished at 11pm, or a plan day you completed last night, is reflected at
 * 6am instead of being frozen at whatever the server knew when it sent.
 */

import { get } from 'svelte/store';
import { navigationStore } from '../../stores/navigationStore';
import { getWakeAlarmSettings } from '../../adapters/settings';
import { BIBLE_BOOKS } from '../bibleData';
import { findAlarmPlan, planDisplayName } from '../readingPlans';
import { pickPlanDay, buildPlaylistForDay, type PlanPlaylist } from '../tts/planPlaylist';
import type { Passage } from '../tts/readingEngine';

export interface AlarmPassage {
  /** Where reading starts: the chapter, or the plan day's first passage. */
  book: string;
  chapter: number;
  /** 'Genesis 1', or a plan day's whole list — for the start screen heading. */
  label: string;
  /** Why this passage, in the user's terms. */
  because: string;
  /** A plan day: every passage, played through and ticked off as it's heard. */
  playlist?: PlanPlaylist;
}

/**
 * The passage Start reading begins with, which is what the saved opening has
 * to match: a plan day's first passage (part of a chapter, on a Gospel Harmony
 * day), otherwise the whole chapter.
 */
export function openingPassage(passage: AlarmPassage): Passage {
  return passage.playlist?.passages[0] ?? { book: passage.book, chapter: passage.chapter };
}

/** Where the reader was last left. Restored from localStorage at boot. */
function currentPosition(): AlarmPassage {
  const nav = get(navigationStore);
  const book = nav.book || 'John';
  const chapter = nav.chapter || 1;
  return {
    book,
    chapter,
    label: `${book} ${chapter}`,
    because: 'where you left off',
  };
}

/**
 * A plan day's passages in a line: runs of chapters joined ("Genesis 1–3,
 * Matthew 1"), and a Gospel Harmony day by its passage names, once each.
 */
function dayLabel(playlist: PlanPlaylist): string {
  if (playlist.planType === 'harmony') {
    return [...new Set(playlist.harmonyRefs.map((r) => r.label))].join(', ');
  }
  const runs: Array<{ book: string; from: number; to: number }> = [];
  for (const { book, chapter } of playlist.chapters) {
    const last = runs[runs.length - 1];
    if (last && last.book === book && chapter === last.to + 1) last.to = chapter;
    else runs.push({ book, from: chapter, to: chapter });
  }
  return runs.map((r) => (r.from === r.to ? `${r.book} ${r.from}` : `${r.book} ${r.from}–${r.to}`)).join(', ');
}

/**
 * The day the plan card would call "today" in the alarm's plan (the newest
 * plan for an alarm saved before plans could be chosen), on the ring day: the
 * oldest day that is due and not done, else that date's own day. Catch-up
 * chapters and Gospel Harmony passages come with it. Null when the plan is
 * finished or removed, or there is nothing to read that day.
 */
async function planPassage(at: Date, planId: string | undefined): Promise<AlarmPassage | null> {
  try {
    const data = findAlarmPlan(planId);
    if (!data) return null;
    const day = await pickPlanDay(data.id, data.plan, at);
    const playlist = await buildPlaylistForDay(data.id, day);
    const first = playlist?.passages[0];
    if (!playlist || !first) return null;

    return {
      book: first.book,
      chapter: first.chapter,
      label: dayLabel(playlist),
      because: `today's reading in ${planDisplayName(data.plan?.config)}`,
      playlist,
    };
  } catch {
    return null;
  }
}

/** Clamp a saved chapter that no longer exists (a shorter book, bad data). */
function clamp(passage: AlarmPassage): AlarmPassage {
  const info = BIBLE_BOOKS.find((b) => b.name === passage.book);
  if (!info) return passage;
  const chapter = Math.min(Math.max(1, passage.chapter), info.chapters);
  if (chapter === passage.chapter) return passage;
  return { ...passage, chapter, label: `${passage.book} ${chapter}` };
}

/**
 * What to read now, or at `at`: the saved opening is made ahead of time for
 * the next ring, which for a plan can be tomorrow's reading. Always returns
 * something — a broken plan or a missing setting falls back to the current
 * position rather than leaving the start screen with nothing to offer.
 */
export async function resolveAlarmPassage(at: Date = new Date()): Promise<AlarmPassage> {
  const alarm = getWakeAlarmSettings();

  if (alarm.source === 'chapter' && alarm.book) {
    return clamp({
      book: alarm.book,
      chapter: alarm.chapter ?? 1,
      label: `${alarm.book} ${alarm.chapter ?? 1}`,
      because: 'the chapter you chose',
    });
  }

  if (alarm.source === 'plan') {
    // Not clamped: the plan's own passages, played as the plan card plays them.
    const fromPlan = await planPassage(at, alarm.planId);
    if (fromPlan) return fromPlan;
    // The chosen plan is finished or removed: say so rather than look like a rest day.
    if (alarm.planId && !findAlarmPlan(alarm.planId)) {
      return clamp({ ...currentPosition(), because: "where you left off — your alarm's plan is no longer active" });
    }
    // No plan, not started, or today is a rest day.
    return clamp({ ...currentPosition(), because: 'where you left off — no plan reading today' });
  }

  return clamp(currentPosition());
}

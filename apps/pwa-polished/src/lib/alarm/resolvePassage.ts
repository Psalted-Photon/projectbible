/**
 * Decide what the wake alarm should read, at the moment it opens.
 *
 * Resolved on the device rather than baked into the push on purpose: a chapter
 * you finished at 11pm, or a plan day you completed last night, is reflected at
 * 6am instead of being frozen at whatever the server knew when it sent.
 */

import { planDayDateStr } from '@projectbible/core';
import { get } from 'svelte/store';
import { navigationStore } from '../../stores/navigationStore';
import { localDateStr } from '../../stores/clockStore';
import { getWakeAlarmSettings } from '../../adapters/settings';
import { BIBLE_BOOKS } from '../bibleData';
import { findAlarmPlan, planDisplayName } from '../readingPlans';

export interface AlarmPassage {
  book: string;
  chapter: number;
  /** 'Genesis 1' — for the start screen heading. */
  label: string;
  /** Why this passage, in the user's terms. */
  because: string;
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
 * The first chapter of a day's reading in the alarm's plan (the newest plan
 * for an alarm saved before plans could be chosen). Returns null when that
 * plan is finished or removed, or that day is not a reading day.
 */
function planPassage(at: Date, planId: string | undefined): AlarmPassage | null {
  try {
    const data = findAlarmPlan(planId);
    const days = data?.plan?.days;
    if (!Array.isArray(days)) return null;

    const date = localDateStr(at);
    const day = days.find((d: any) => planDayDateStr(d.date) === date);
    const first = day?.chapters?.[0];
    if (!first?.book || !first?.chapter) return null;

    return {
      book: first.book,
      chapter: first.chapter,
      label: `${first.book} ${first.chapter}`,
      because: `today's reading in ${planDisplayName(data?.plan?.config)}`,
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
export function resolveAlarmPassage(at: Date = new Date()): AlarmPassage {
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
    const fromPlan = planPassage(at, alarm.planId);
    if (fromPlan) return clamp(fromPlan);
    // The chosen plan is finished or removed: say so rather than look like a rest day.
    if (alarm.planId && !findAlarmPlan(alarm.planId)) {
      return clamp({ ...currentPosition(), because: "where you left off — your alarm's plan is no longer active" });
    }
    // No plan, not started, or today is a rest day.
    return clamp({ ...currentPosition(), because: 'where you left off — no plan reading today' });
  }

  return clamp(currentPosition());
}

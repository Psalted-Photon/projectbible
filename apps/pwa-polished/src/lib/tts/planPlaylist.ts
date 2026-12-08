/**
 * A day's reading, as a list of passages Read Aloud can play straight through.
 *
 * A card that is already showing a day hands that day straight to
 * `buildPlaylistForDay`, so the button plays what the card lists — including
 * an overdue day on a plan that is behind. `getTodayPlaylist` keeps the old
 * route from storage for any caller with no card in front of it.
 */

import { get } from 'svelte/store';
import type { HarmonyPassage, HarmonySection } from '@projectbible/core';
import { planDayDateStr } from '@projectbible/core';
import { normalizeBookName } from '../bibleData';
import { readingProgressStore } from '../../stores/ReadingProgressStore';
import { localDateStr } from '../../stores/clockStore';
import { navigationStore } from '../../stores/navigationStore';
import { startReadingPlaylist, type Passage } from './readingEngine';
import { beginPlanRun } from './planTicker';

const STORAGE_ACTIVE_PLAN = 'projectbible_active_reading_plan'; // legacy key
const STORAGE_ACTIVE_PLANS = 'projectbible_active_reading_plans';
const CATCHUP_STORAGE_PREFIX = 'projectbible_catchup_days_';

/** Today's reading, ready to play, plus what has to be ticked off afterwards. */
export interface PlanPlaylist {
  planId: string;
  dayNumber: number;
  planType: 'standard' | 'harmony';
  passages: Passage[];
  /**
   * Which section and passage each entry came from, for a harmony day. Same
   * length and order as `passages`; empty for a standard day, whose entries are
   * ticked by book and chapter instead.
   */
  harmonyRefs: Array<{ sectionId: number | string; label: string }>;
  /** The harmony day's section template, so progress can be created on demand. */
  harmonySections: HarmonySection[];
  /** Every chapter of the day, for creating a standard day's progress row. */
  chapters: Array<{ book: string; chapter: number }>;
}

/** The plan the widgets show: the most recently added one. */
function loadActivePlan(): { id: string; plan: any } | null {
  try {
    const storedNew = localStorage.getItem(STORAGE_ACTIVE_PLANS) ?? sessionStorage.getItem(STORAGE_ACTIVE_PLANS);
    if (storedNew) {
      const arr: Array<{ id: string; plan: any }> = JSON.parse(storedNew);
      if (arr.length > 0) return arr[arr.length - 1];
      return null;
    }
    const storedOld = localStorage.getItem(STORAGE_ACTIVE_PLAN);
    if (storedOld) return JSON.parse(storedOld);
  } catch {
    // A corrupt plan is not worth a thrown error at the tap of a play button.
  }
  return null;
}

/** Whether a reading plan has been started on this device. */
export function hasActivePlan(): boolean {
  return !!loadActivePlan()?.plan?.days?.length;
}

/** Catch-up days the plan screen has generated for this plan, if any. */
function loadCatchUpDays(planId: string): Array<{ dayNumber: number; chapters: Array<{ book: string; chapter: number }> }> {
  try {
    const raw = localStorage.getItem(`${CATCHUP_STORAGE_PREFIX}${planId}`);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/**
 * The day both plan cards call "today".
 *
 * The first day that is due and not finished — which is what the Reading Plan
 * modal shows, and is catch-up aware. Once everything due is done it falls back
 * to today's own day, so a finished day still has something to play.
 */
function pickTodayDay(plan: any, progress: Map<number, boolean>, todayStr: string): any | null {
  const firstDue = plan.days.find(
    (day: any) => planDayDateStr(day.date) <= todayStr && !progress.get(day.dayNumber)
  );
  if (firstDue) return firstDue;
  return plan.days.find((day: any) => planDayDateStr(day.date) === todayStr) ?? null;
}

/**
 * The day the plan cards would call "today" in one plan on the date given, or
 * null when there is none (caught up, and that date is not a reading day).
 * The Auto-Read Alarm picks its reading with this, for the plan it is set to
 * and the morning it rings.
 */
export async function pickPlanDay(planId: string, plan: any, at: Date = new Date()): Promise<any | null> {
  if (!Array.isArray(plan?.days) || plan.days.length === 0) return null;
  const entries = await readingProgressStore.getProgressForPlan(planId);
  const completed = new Map<number, boolean>(entries.map((e) => [e.dayNumber, !!e.completed]));
  return pickTodayDay(plan, completed, localDateStr(at));
}

/**
 * Build today's playlist, or null when there is nothing to play.
 *
 * For callers with no day in hand — the plan is found in storage and the day
 * picked the same way the Reading Plan modal picks it.
 */
export async function getTodayPlaylist(): Promise<PlanPlaylist | null> {
  const active = loadActivePlan();
  if (!active?.plan?.days?.length) return null;
  const day = await pickPlanDay(active.id, active.plan);
  return buildPlaylistForDay(active.id, day);
}

/**
 * One given day of one given plan, ready to play, or null when it is empty.
 *
 * The day comes from the card that is showing it, so there is no second guess
 * at which day is meant. Book names in plan data are the plural form
 * ("Psalms") where the reader's canon is singular, so every name is normalized
 * on the way out — the engine looks chapters up by that name and speaks it
 * aloud through the same normalization.
 */
export async function buildPlaylistForDay(planId: string, day: any): Promise<PlanPlaylist | null> {
  if (!day) return null;

  const entries = await readingProgressStore.getProgressForPlan(planId);

  const sections: HarmonySection[] = day.harmonySections ?? [];
  if (sections.length > 0) {
    const passages: Passage[] = [];
    const harmonyRefs: PlanPlaylist['harmonyRefs'] = [];
    for (const section of sections) {
      for (const p of section.passages) {
        const parts = splitHarmonyPassage(p);
        passages.push(...parts);
        // One ref per emitted passage, so the two stay in step even when a
        // passage crosses a chapter boundary and becomes several.
        for (let i = 0; i < parts.length; i++) {
          harmonyRefs.push({ sectionId: section.section, label: p.label });
        }
      }
    }
    if (passages.length === 0) return null;

    const chapterRefs = sections.flatMap((s) => s.chapter_refs ?? []);
    const chapters = [...new Map(chapterRefs.map((r) => [r.book + r.chapter, r])).values()];
    return {
      planId,
      dayNumber: day.dayNumber,
      planType: 'harmony',
      passages,
      harmonyRefs,
      harmonySections: sections,
      chapters,
    };
  }

  // A standard day, with any catch-up chapters the plan screen has added — the
  // card lists those too, so playback has to include them.
  const catchUp = loadCatchUpDays(planId).find((d) => d.dayNumber === day.dayNumber);
  const entry = entries.find((e) => e.dayNumber === day.dayNumber);
  const added = entry?.catchUpAdjustment?.addedChapters ?? catchUp?.chapters ?? [];
  const chapters = [...(day.chapters ?? []), ...added].map((c: any) => ({
    book: normalizeBookName(c.book),
    chapter: c.chapter,
  }));
  if (chapters.length === 0) return null;

  return {
    planId,
    dayNumber: day.dayNumber,
    planType: 'standard',
    passages: chapters.map((c) => ({ book: c.book, chapter: c.chapter })),
    harmonyRefs: [],
    harmonySections: [],
    chapters,
  };
}

/** True when the day runs straight through one book, as the plan links judge it. */
function isConsecutiveDay(chapters: Array<{ book: string; chapter: number }>): boolean {
  if (chapters.length <= 1) return true;
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].book !== chapters[i - 1].book) return false;
    if (chapters[i].chapter !== chapters[i - 1].chapter + 1) return false;
  }
  return true;
}

/**
 * The reader goes to the day's first passage, marked the way the plan's own
 * links mark it. `false` because the plan paints its own green mark, so no
 * category-colored one too.
 */
export function goToPlanStart(playlist: PlanPlaylist): void {
  const first = playlist.passages[0];
  if (!first) return;
  navigationStore.setReadingPlanActiveTarget(
    first.book,
    first.chapter,
    first.startVerse ?? null,
    isConsecutiveDay(playlist.chapters)
  );
  navigationStore.navigateTo(get(navigationStore).translation, first.book, first.chapter, first.startVerse ?? null, false);
}

/**
 * Play the day straight through, ticking each passage off as it's heard. The
 * reader goes to the first passage now rather than at the engine's first clock
 * tick: synthesis takes a while, and until then the page sat wherever the user
 * happened to be. The voice has to be on the device already.
 */
export function playPlanPlaylist(playlist: PlanPlaylist): void {
  goToPlanStart(playlist);
  beginPlanRun(playlist);
  void startReadingPlaylist(get(navigationStore).translation, playlist.passages);
}

/**
 * One harmony passage as one or more playable passages.
 *
 * Robertson's sections can run across a chapter break — Mark 6:30 to 7:23 is
 * one passage in the plan, but the engine reads one chapter at a time, so it
 * becomes three: the tail of 6, all of 7's start... and so on. They are ticked
 * off together, as the one passage the plan calls them.
 */
function splitHarmonyPassage(p: HarmonyPassage): Passage[] {
  const book = normalizeBookName(p.book);
  const endChapter = p.endChapter ?? p.startChapter;
  if (endChapter <= p.startChapter) {
    return [{ book, chapter: p.startChapter, startVerse: p.startVerse, endVerse: p.endVerse }];
  }

  const out: Passage[] = [];
  for (let ch = p.startChapter; ch <= endChapter; ch++) {
    out.push({
      book,
      chapter: ch,
      startVerse: ch === p.startChapter ? p.startVerse : 1,
      endVerse: ch === endChapter ? p.endVerse : null,
    });
  }
  return out;
}

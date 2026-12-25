/**
 * Reading a plan's day in the reader: opening a passage, and the buttons at the
 * end of each one that tick it off and carry on.
 *
 * The day being read is kept in readingSessionStore with its whole list of
 * readings, so the reader needs nothing but the session to know what comes next.
 */

import { get } from 'svelte/store';
import { navigationStore } from '../../stores/navigationStore';
import { readingSessionStore, type ReadingSession } from '../../stores/readingSessionStore';
import { activePlans, openPlan } from './appPlans';
import type { PlanDay, Reading } from './engine';
import { dayReadings } from './stats';

/** Whether one reading runs straight on into the next, so there's nowhere to jump to. */
export function runsOn(from: Reading, to: Reading | undefined): boolean {
  if (!to || from.section || to.section || from.book !== to.book) return false;
  return from.toEnd
    ? to.fromTop && to.startChapter === from.endChapter + 1
    : to.startChapter === from.endChapter && to.startVerse === from.endVerse + 1;
}

/** Where a reading starts: its verse, or null for the top of the chapter, title and all. */
const startVerse = (reading: Reading) => (reading.fromTop ? null : reading.startVerse);

/** The plan's green mark, on a reading's first verse. */
export function markReading(reading: Reading): void {
  navigationStore.setReadingPlanActiveTarget(reading.book, reading.startChapter, startVerse(reading), false);
}

/** Opens one of a day's readings in the reader and starts following the day. */
export function openReading(planId: string, planName: string, day: PlanDay, reading: Reading): void {
  const readings = dayReadings(day);
  readingSessionStore.setSession({ planId, planName, day: day.key ?? 0, readings, index: Math.max(0, readings.indexOf(reading)) });
  markReading(reading);
  // false: the plan paints its own green mark, so no category-colored one too.
  navigationStore.navigateTo(get(navigationStore).translation, reading.book, reading.startChapter, startVerse(reading), false);
}

export interface PlanStop {
  session: ReadingSession;
  /** The reading that ends here, by its place in the day. */
  index: number;
  reading: Reading;
  next: Reading | null;
  /** What "done" covers: this reading, and those read straight into it. */
  covers: Reading[];
}

/**
 * The day's readings that end in this chapter and have somewhere to go next.
 * One that runs straight on into the next has no buttons: just keep reading.
 */
export function stopsIn(session: ReadingSession | null, book: string, chapter: number): PlanStop[] {
  if (!session) return [];
  const { readings, index: at } = session;
  return readings.flatMap((reading, index): PlanStop[] => {
    if (reading.book !== book || reading.endChapter !== chapter) return [];
    const next = readings[index + 1];
    if (runsOn(reading, next)) return [];
    // The Gospel Harmony goes back and forth over the same chapters, so only the passage being read has buttons.
    if (reading.section && index !== at) return [];
    let first = index;
    while (first > 0 && first !== at && runsOn(readings[first - 1], readings[first])) first--;
    return [{ session, index, reading, next: next ?? null, covers: readings.slice(first, index + 1) }];
  });
}

/** A day that was being read when the app updated knows only its number: find its readings again. */
export async function finishOldSession(): Promise<void> {
  const old = readingSessionStore.takeOld();
  const entry = old && activePlans().find((plan) => plan.id === old.planId);
  if (!entry) return;
  const { name, plan } = await openPlan(entry);
  const day = plan.days.find((item) => item.key === old.dayNumber);
  if (!day || get(readingSessionStore)) return;
  const readings = dayReadings(day);
  if (readings.length) {
    readingSessionStore.setSession({ planId: old.planId, planName: name, day: old.dayNumber, readings, index: Math.min(old.passageIndex ?? 0, readings.length - 1) });
  }
}

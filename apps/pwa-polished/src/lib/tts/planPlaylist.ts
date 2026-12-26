/**
 * A day's reading, as a list of passages Read Aloud can play straight through.
 *
 * A card that is already showing a day hands that day straight to
 * `buildPlaylistForDay`, so the button plays what the card lists — including
 * an overdue day on a plan that is behind. `getTodayPlaylist` finds the day
 * itself, for any caller with no card in front of it.
 */

import { activePlans, yourPlan, planDayFor } from '../planMaker/appPlans';
import type { PlanDay, Reading } from '../planMaker/engine';
import { markReading, openReading } from '../planMaker/readPlan';
import { dayReadings } from '../planMaker/stats';
import { planDisplayName } from '../readingPlans';
import { navigationStore } from '../../stores/navigationStore';
import { get } from 'svelte/store';
import { startReadingPlaylist, type Passage, type StartOptions } from './readingEngine';
import { beginPlanRun } from './planTicker';

/** A day's reading, ready to play, plus what has to be ticked off afterwards. */
export interface PlanPlaylist {
  planId: string;
  planName: string;
  day: PlanDay;
  passages: Passage[];
  /** The reading each passage is part of, in step with `passages`. */
  readings: Reading[];
}

/** Whether a reading plan has been started on this device. */
export const hasActivePlan = (): boolean => !!yourPlan();

/** Today's playlist in the plan being read, or null when there is nothing to play. */
export async function getTodayPlaylist(): Promise<PlanPlaylist | null> {
  const plan = yourPlan();
  return plan && buildPlaylistForDay(plan.id, await planDayFor(plan));
}

/** One given day of one given plan, ready to play, or null when it is empty. */
export function buildPlaylistForDay(planId: string, day: PlanDay | null): PlanPlaylist | null {
  if (!day) return null;
  const passages: Passage[] = [];
  const readings: Reading[] = [];
  for (const reading of dayReadings(day)) {
    for (const passage of passagesOf(reading)) {
      passages.push(passage);
      readings.push(reading);
    }
  }
  if (!passages.length) return null;
  const plan = activePlans().find((entry) => entry.id === planId)?.plan;
  return { planId, planName: planDisplayName(plan?.config), day, passages, readings };
}

/** The reader goes to the day's first passage, marked the way the plan's own links mark it. */
export function goToPlanStart({ planId, planName, day, readings }: PlanPlaylist): void {
  openReading(planId, planName, day, readings[0]);
}

/**
 * Play the day straight through, ticking each passage off as it's heard. The
 * reader goes to the first passage now rather than at the engine's first clock
 * tick: synthesis takes a while, and until then the page sat wherever the user
 * happened to be. The voice has to be on the device already.
 */
export function playPlanPlaylist(playlist: PlanPlaylist, opts: StartOptions = {}): void {
  const { translation } = get(navigationStore);
  const [first] = playlist.readings;
  markReading(first);
  navigationStore.navigateTo(translation, first.book, first.startChapter, first.fromTop ? null : first.startVerse, false);
  beginPlanRun(playlist);
  void startReadingPlaylist(translation, playlist.passages, opts);
}

/**
 * One reading as playable passages. The engine reads one chapter at a time, so
 * a passage that runs over a chapter break becomes several, ticked off together
 * when the last of them has been heard.
 */
function passagesOf(reading: Reading): Passage[] {
  const { book, startChapter, endChapter } = reading;
  return Array.from({ length: endChapter - startChapter + 1 }, (_, i) => {
    const chapter = startChapter + i;
    return {
      book,
      chapter,
      // Left out for a whole chapter, which is announced and read as one.
      ...(i === 0 && !reading.fromTop ? { startVerse: reading.startVerse } : {}),
      ...(chapter === endChapter && !reading.toEnd ? { endVerse: reading.endVerse } : {}),
    };
  });
}

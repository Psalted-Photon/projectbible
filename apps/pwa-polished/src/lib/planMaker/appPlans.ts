/**
 * The reading plans on this device: opening, making, ticking, catching up,
 * renaming, archiving and deleting them, and queueing each change for the cloud.
 *
 * Everything in the app that needs to know what a plan reads today comes
 * through here, so the plan window, Profile, Read Aloud, the alarm and the
 * reader all agree. How a saved plan becomes days is in view.ts. Opening a plan
 * never writes to it.
 */

import { get } from 'svelte/store';
import { getRemotePlanStatuses, planUploadOp } from '../../adapters/SyncedReadingAdapter';
import { localDateStr } from '../../stores/clockStore';
import {
  readingProgressStore, type DayItems, type HarmonySectionProgress, type ReadingProgressEntry, type TickChange,
} from '../../stores/ReadingProgressStore';
import { readingSessionStore } from '../../stores/readingSessionStore';
import { userProfileStore } from '../../stores/userProfileStore';
import { ACTIVE_PLANS_KEY, LEGACY_ACTIVE_PLAN_KEY, currentPlan, readActivePlans } from '../readingPlans';
import { syncQueue } from '../sync/SyncQueueService';
import type { PlanDay, Reading } from './engine';
import type { Plan, Recipe } from './recipe';
import type { SavedPlan } from './saved';
import { dayReadings, dayToRead } from './stats';
import { passageText } from './words';
import {
  chapterTickedAt, lastKey, newStoredPlan, passageTickedAt, viewPlan, withDays,
  type ExtraDay, type StoredDay, type StoredPlan,
} from './view';

const HISTORY_KEY = 'projectbible_reading_plan_history';
const EXTRA_DAYS_PREFIX = 'projectbible_catchup_days_';

export interface PlanEntry {
  id: string;
  plan: StoredPlan;
}
interface HistoryEntry extends PlanEntry {
  createdAt: string;
  completedAt: string | null;
}

// ── Storage ──────────────────────────────────────────────────────────────

const signedIn = () => get(userProfileStore).isSignedIn;
const usable = (entry: PlanEntry) => !!entry?.id && Array.isArray(entry.plan?.days) && entry.plan.days.length > 0;

function readList<T>(key: string): T[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
const readHistory = () => readList<HistoryEntry>(HISTORY_KEY);

/** Throws when the device is out of room, having changed nothing. */
function writeActive(plans: PlanEntry[]): void {
  const storage = signedIn() ? localStorage : sessionStorage;
  if (plans.length) storage.setItem(ACTIVE_PLANS_KEY, JSON.stringify(plans));
  else storage.removeItem(ACTIVE_PLANS_KEY);
}
function writeHistory(history: HistoryEntry[]): void {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

/** The old catch-up days, which only the device that made them has. */
function extraDays(id: string): ExtraDay[] {
  return readList<ExtraDay>(EXTRA_DAYS_PREFIX + id).filter((day) => day?.date && Array.isArray(day.chapters));
}

/** The active list as saved. Changes go through this one, so an entry that can't be shown is still kept. */
const listed = () => readActivePlans().plans as PlanEntry[];
/** Every plan being read, oldest first. */
export const activePlans = (): PlanEntry[] => listed().filter(usable);
/** The plan Profile, Read Aloud and Voice Control mean by "your plan". */
export const yourPlan = (): PlanEntry | null => currentPlan(activePlans());

/**
 * What the plan window does on opening, before it reads: moves a plan off the
 * one-plan key the first version used, and brings back any the history lists as
 * unfinished that the active list has lost.
 */
export function tidyPlans(): void {
  const { from } = readActivePlans();
  const active = listed();
  const lost = readHistory().filter(
    (entry) => entry.completedAt === null && usable(entry) && !active.some((plan) => plan.id === entry.id),
  );
  if (!lost.length && from !== 'legacy') return;
  if (!signedIn()) return;
  writeActive([...active, ...lost.map(({ id, plan }) => ({ id, plan }))]);
  if (from === 'legacy') localStorage.removeItem(LEGACY_ACTIVE_PLAN_KEY);
}

// ── Opening ──────────────────────────────────────────────────────────────

/** A plan with its progress, as the screens show it. */
export async function openPlan({ id, plan }: PlanEntry): Promise<SavedPlan> {
  return viewPlan(id, plan, await readingProgressStore.getProgressForPlan(id), extraDays(id), localDateStr);
}

export async function openArchive(): Promise<SavedPlan[]> {
  const done = readHistory()
    .filter((entry) => entry.completedAt && usable(entry))
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  return Promise.all(
    done.map(async (entry) => ({ ...(await openPlan(entry)), finished: localDateStr(new Date(entry.completedAt!)) })),
  );
}

/** What a plan has to read on a date: the oldest unfinished day due by then, else that date's own. */
export async function planDayFor(entry: PlanEntry, at: Date = new Date()): Promise<PlanDay | null> {
  return dayToRead((await openPlan(entry)).plan.days, localDateStr(at));
}

// ── Ticking ──────────────────────────────────────────────────────────────

const progressSections = (day: StoredDay): HarmonySectionProgress[] =>
  (day.harmonySections ?? []).map(({ section, title, passages }) => ({
    sectionId: section,
    title,
    completed: false,
    passages: passages.map(({ moved: _moved, ...passage }) => ({ ...passage, completed: false })),
  }));

/**
 * What a day's row should list, and the ticks it's owed. A row from the older
 * app can say its day is done without a tick on each chapter; those are written
 * in before anything else about the day changes, so the day can't lose them.
 */
function rowContents(plan: StoredPlan, day: StoredDay | undefined, row: ReadingProgressEntry | undefined, extra: ExtraDay | undefined) {
  const owed: TickChange[] = [];
  const whole = !plan.maker && row?.completed;
  if (day?.harmonySections?.length) {
    const sections = progressSections(day);
    if (whole) {
      for (const { sectionId, passages } of sections) {
        for (const { label } of passages) {
          if (passageTickedAt(row!.harmonySections, sectionId, label) === undefined) {
            owed.push({ section: sectionId, label, done: true, at: row!.completedAt ?? row!.createdAt });
          }
        }
      }
    }
    return { items: { sections } as DayItems, owed };
  }
  const own = day?.chapters ?? [];
  if (whole) {
    for (const { book, chapter } of own) {
      if (chapterTickedAt(row!.chaptersRead, book, chapter) !== undefined) continue;
      owed.push({ book, chapter, done: true, at: row!.completedAt ?? row!.createdAt });
    }
  }
  const added = plan.maker ? [] : [...(row?.catchUpAdjustment?.addedChapters ?? []), ...(extra?.chapters ?? [])];
  return { items: { chapters: [...own, ...added] } as DayItems, owed };
}

async function writeTicks(id: string, plan: StoredPlan, changes: Map<number, TickChange[]>): Promise<void> {
  for (const [dayNumber, wanted] of changes) {
    const day = plan.days.find((item) => item.dayNumber === dayNumber);
    const extra = plan.maker ? undefined : extraDays(id).find((item) => item.dayNumber === dayNumber);
    if (!day && !extra) continue;
    const row = await readingProgressStore.getDayProgress(id, dayNumber);
    const { items, owed } = rowContents(plan, day, row, extra);
    await readingProgressStore.applyTicks(id, dayNumber, items, [...owed, ...wanted]);
  }
}

const findPlan = (id: string): StoredPlan | null =>
  [...activePlans(), ...readHistory()].find((entry) => entry.id === id)?.plan ?? null;

/** Tick readings off, or untick them. Ones already that way are left alone. */
export async function tickReadings(id: string, readings: Reading[], done: boolean, at = Date.now()): Promise<void> {
  const plan = findPlan(id);
  if (!plan) return;
  const changes = new Map<number, TickChange[]>();
  for (const { ticks = [] } of readings) {
    for (const { day, ...what } of ticks) {
      changes.set(day, [...(changes.get(day) ?? []), { ...what, done, at } as TickChange]);
    }
  }
  await writeTicks(id, plan, changes);
}

// ── Changing plans ───────────────────────────────────────────────────────

async function upload({ id, plan }: PlanEntry): Promise<void> {
  if (signedIn()) await syncQueue.enqueue(planUploadOp(id, plan));
}

/** Saves a new plan and gives back its id. */
export async function createPlan(name: string, recipe: Recipe, plan: Plan): Promise<string> {
  const now = Date.now();
  // The id doubles as the time it was made.
  const entry: PlanEntry = { id: `plan_${now}`, plan: newStoredPlan(name, recipe, plan, now) };
  writeActive([...listed(), entry]);
  await upload(entry);
  return entry.id;
}

/**
 * Days from before a catch-up, with what's been ticked since: for Undo. The
 * same passage read twice in a plan is matched in the order it comes up.
 */
export function daysToRestore(before: PlanDay[], now: PlanDay[]): PlanDay[] {
  const key = (r: Reading) => `${passageText(r)}|${r.section ?? ''}`;
  const current = new Map<string, Reading[]>();
  for (const reading of now.flatMap(dayReadings)) current.set(key(reading), [...(current.get(key(reading)) ?? []), reading]);
  return before.map((day) => ({
    ...day,
    tracks: day.tracks.map((track) => track.map((reading) => {
      const same = current.get(key(reading))?.shift();
      return same ? { ...reading, done: same.done, doneAt: same.doneAt } : reading;
    })),
  }));
}

/**
 * Saves a plan's days after catching up, or after undoing it. Its progress goes
 * first: each day's row is made to match what the day will hold, so a tick is
 * never left behind on a day that no longer lists it.
 */
export async function saveDays(view: SavedPlan, days: PlanDay[]): Promise<void> {
  const entry = activePlans().find((item) => item.id === view.id);
  if (!entry) return;
  const rows = await readingProgressStore.getProgressForPlan(entry.id);
  const { plan, refs } = withDays(entry.plan, view, days, lastKey(entry.plan, rows, extraDays(entry.id)) + 1, Date.now());

  const changes = new Map<number, TickChange[]>(rows.map((row) => [row.dayNumber, []]));
  for (const [reading, { day, ...what }] of refs) {
    if (!reading.done) continue;
    const row = rows.find((item) => item.dayNumber === day);
    const at = reading.doneAt || row?.completedAt || row?.createdAt || Date.now();
    changes.set(day, [...(changes.get(day) ?? []), { ...what, done: true, at } as TickChange]);
  }
  await writeTicks(entry.id, plan, changes);

  const saved = { id: entry.id, plan };
  writeActive(listed().map((item) => (item.id === entry.id ? saved : item)));
  // A day being followed in the reader would tick its readings where they used to be.
  if (get(readingSessionStore)?.planId === entry.id) readingSessionStore.clearSession();
  await upload(saved);
}

export async function renamePlan(id: string, name: string): Promise<void> {
  const plans = listed();
  const entry = plans.find((item) => item.id === id);
  if (!entry) return;
  entry.plan.config.name = name;
  writeActive(plans);
  const history = readHistory();
  const past = history.find((item) => item.id === id);
  if (past) {
    past.plan.config.name = name;
    writeHistory(history);
  }
  if (!signedIn()) return;
  await syncQueue.enqueue({
    type: 'UPDATE',
    table: 'reading_plans',
    id,
    data: { name, config: JSON.stringify(entry.plan.config), updated_at: new Date().toISOString() },
  });
}

export async function deletePlan(id: string): Promise<void> {
  writeActive(listed().filter((item) => item.id !== id));
  writeHistory(readHistory().filter((item) => item.id !== id));
  if (signedIn()) await syncQueue.enqueue({ type: 'DELETE', table: 'reading_plans', id });
}

/** Moves a finished plan to the Completed archive. */
export async function archivePlan(id: string): Promise<void> {
  const plans = listed();
  const entry = plans.find((item) => item.id === id);
  if (!entry) return;
  const now = Date.now();
  const at = new Date(now).toISOString();
  // Into the archive before it leaves the active list, so it's never in neither.
  const history = readHistory();
  const past = history.find((item) => item.id === id);
  if (past) Object.assign(past, { plan: entry.plan, completedAt: at });
  else history.unshift({ ...entry, createdAt: at, completedAt: at });
  writeHistory(history);
  writeActive(plans.filter((item) => item.id !== id));
  if (!signedIn()) return;
  await syncQueue.enqueue({
    type: 'UPDATE',
    table: 'reading_plans',
    id,
    data: { status: 'archived', archived_at: now, completed_at: at, updated_at: at },
  });
}

/**
 * Send up any plan the cloud doesn't have, after a pull has said what it has.
 * One it lists as archived or deleted stays that way. Plans from the older app
 * go up again even when it has them, since some were saved there without their days.
 */
export async function uploadMissingPlans(): Promise<void> {
  if (!signedIn()) return;
  const known = getRemotePlanStatuses();
  for (const entry of activePlans()) {
    const status = known[entry.id];
    if (status && (status !== 'active' || entry.plan.maker)) continue;
    try {
      await upload(entry);
    } catch (err) {
      console.warn('[ReadingPlan] Could not queue a plan for upload:', entry.id, err);
    }
  }
}

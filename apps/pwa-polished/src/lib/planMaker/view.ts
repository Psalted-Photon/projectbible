/**
 * Between the plans the app saves and the plan maker's own days.
 *
 * Two kinds of saved plan exist. One made before the plan maker lists whole
 * chapters (or Robertson's sections) for each day, and is read exactly as it
 * is: never remade from its settings, never rewritten just to be shown. One
 * made by the plan maker lists passages, in the shape Gospel Harmony plans have
 * always used, so a device still running the older app can show and tick it.
 * It also carries `maker`.
 *
 * Progress is a row per plan and day, under the day's `dayNumber`. That number
 * never changes or gets reused, whatever catching up does to the days.
 *
 * Pure code, like the rest of this folder. appPlans.ts does the saving.
 */

import { planDayDateStr } from '@projectbible/core';
import { normalizeBookName } from '../bibleData';
import { planDisplayName } from '../readingPlans';
import type { ChapterProgress, HarmonySectionProgress, ReadingProgressEntry } from '../../stores/ReadingProgressStore';
import { addDays, type PlanDay, type Reading, type TickRef } from './engine';
import { passageSize, type Plan, type Recipe, type TrackInfo } from './recipe';
import type { SavedPlan } from './saved';
import { dayReadings, hasReading } from './stats';
import { passageText } from './words';

export interface StoredPassage {
  label: string;
  book: string;
  startChapter: number;
  startVerse: number;
  endChapter: number;
  /** null reads to the end of the chapter. */
  endVerse: number | null;
  moved?: boolean;
}
export interface StoredSection {
  section: number | string;
  title: string;
  passages: StoredPassage[];
  chapter_refs?: StoredChapter[];
  /** Plan maker: which track it belongs to, and whether its title is shown. */
  track?: number;
  heading?: boolean;
}
export interface StoredChapter {
  book: string;
  chapter: number;
  moved?: boolean;
}
export interface StoredDay {
  date: string | Date;
  dayNumber: number;
  chapters: StoredChapter[];
  harmonySections?: StoredSection[];
  /** Readings catching up took off this day. */
  movedAway?: number;
}
/** What the plan maker adds to a saved plan. */
export interface Maker {
  v: 1;
  tracks: TrackInfo[];
  weekdays: boolean[];
  recipe?: Recipe;
  /** When its days last changed, so the newest arrangement wins on every device. */
  revised: number;
  /** Days catching up left with nothing on them. */
  emptied?: Array<{ date: string; dayNumber: number; movedAway: number }>;
}
export interface StoredPlan {
  config: any;
  totalDays: number;
  totalChapters: number;
  avgChaptersPerDay: number;
  days: StoredDay[];
  maker?: Maker;
  [extra: string]: unknown;
}
/** The older app's "dedicated catch-up days". */
export interface ExtraDay {
  dayNumber: number;
  date: string;
  chapters: StoredChapter[];
}

const ONE_TRACK: TrackInfo[] = [{ id: 'all', label: 'Reading' }];
export const chapterKey = (book: string, chapter: number) => `${normalizeBookName(book)}::${chapter}`;

// ── Ticks ────────────────────────────────────────────────────────────────

/** When a chapter was ticked, or undefined while it isn't. */
export function chapterTickedAt(read: ChapterProgress[] | undefined, book: string, chapter: number): number | undefined {
  const key = chapterKey(book, chapter);
  const actions = (read ?? [])
    .filter((item) => chapterKey(item.book, item.chapter) === key)
    .flatMap((item) => item.actions ?? [])
    .sort((a, b) => a.timestamp - b.timestamp);
  // Two devices can each tick it. The first tick since it was last unticked is when it was read.
  let at: number | undefined;
  for (const action of actions) at = action.type === 'checked' ? (at ?? action.timestamp) : undefined;
  return at;
}

/** When a passage was ticked, or undefined while it isn't. */
export function passageTickedAt(sections: HarmonySectionProgress[] | undefined, section: number | string, label: string): number | undefined {
  const found = sections
    ?.find((item) => String(item.sectionId) === String(section))
    ?.passages.find((item) => item.label === label);
  return found?.completed ? (found.completedAt ?? 0) : undefined;
}

// ── Saved plan → days ────────────────────────────────────────────────────

function readingFrom(p: Omit<StoredPassage, 'label'>, section?: string): Reading | null {
  const book = normalizeBookName(p.book);
  const size = passageSize(book, p.startChapter, p.startVerse, p.endChapter, p.endVerse);
  if (!size) return null;
  const { startChapter, startVerse, endChapter } = p;
  return {
    book, startChapter, startVerse, endChapter, ...size,
    split: !section && !(size.fromTop && size.toEnd),
    ...(section ? { section } : {}),
    ...(p.moved ? { moved: true } : {}),
  };
}
const chapterReading = (c: StoredChapter) =>
  readingFrom({ book: c.book, startChapter: c.chapter, startVerse: 1, endChapter: c.chapter, endVerse: null, moved: c.moved });

/**
 * A saved plan as the screens show it. `rows` is its progress, `extra` its old
 * catch-up days, and `dateOf` turns a moment into the reader's own date.
 */
export function viewPlan(
  id: string,
  stored: StoredPlan,
  rows: ReadingProgressEntry[],
  extra: ExtraDay[],
  dateOf: (ms: number) => string,
): SavedPlan {
  const { config, maker } = stored;
  const rowOf = new Map(rows.map((row) => [row.dayNumber, row]));
  const tracks = maker?.tracks ?? ONE_TRACK;
  const now = dateOf(Date.now());
  const tick = (reading: Reading, at: number | undefined, date: string) => {
    if (at === undefined) return;
    reading.doneAt = at;
    // A tick saved without its time counts as read on its day.
    reading.done = at > 0 ? dateOf(at) : date < now ? date : now;
  };

  // Sorted by date: the older app's backwards plans are saved last day first.
  const days: PlanDay[] = stored.days
    .map((from): PlanDay => {
      const date = planDayDateStr(from.date);
      const row = rowOf.get(from.dayNumber);
      const day: PlanDay = { date, key: from.dayNumber, number: 0, tracks: tracks.map(() => []) };
      if (from.movedAway) day.movedAway = from.movedAway;
      // The older app could mark a day done without a tick on every chapter.
      const whole = !maker && row?.completed ? (row.completedAt ?? 0) : undefined;
      if (from.harmonySections?.length) {
        for (const { section, title, track = 0, heading = !maker, passages } of from.harmonySections) {
          for (const passage of passages) {
            const reading = readingFrom(passage, heading ? `§${String(section).replace(/\+\d+$/, '')} ${title}` : undefined);
            if (!reading) continue;
            reading.ticks = [{ day: from.dayNumber, section, label: passage.label }];
            tick(reading, passageTickedAt(row?.harmonySections, section, passage.label) ?? whole, date);
            day.tracks[track].push(reading);
          }
        }
      } else {
        for (const chapter of from.chapters ?? []) {
          const reading = chapterReading(chapter);
          if (!reading) continue;
          reading.ticks = [{ day: from.dayNumber, book: reading.book, chapter: chapter.chapter }];
          tick(reading, chapterTickedAt(row?.chaptersRead, chapter.book, chapter.chapter) ?? whole, date);
          day.tracks[0].push(reading);
        }
      }
      return day;
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!maker) addOldCatchUp(days, stored, rowOf, extra, tick);
  for (const { date, dayNumber, movedAway } of maker?.emptied ?? []) {
    if (!days.some((day) => day.date === date)) days.push({ date, key: dayNumber, number: 0, tracks: tracks.map(() => []), movedAway });
  }
  return {
    id,
    name: planDisplayName(config),
    weekdays: maker?.weekdays ?? weekdaysOf(config),
    recipe: maker?.recipe,
    plan: { tracks, days: withDaysOff(days) },
  };
}

function weekdaysOf(config: any): boolean[] {
  const off = new Set<number>(config?.excludedWeekdays ?? []);
  const days = Array.from({ length: 7 }, (_, day) => !off.has(day));
  return days.some(Boolean) ? days : days.map(() => true);
}

/** Puts the days off back between the reading days, and numbers those. */
function withDaysOff(days: PlanDay[]): PlanDay[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const dates = [...byDate.keys()].sort();
  const out: PlanDay[] = [];
  let number = 0;
  for (let date = dates[0]; date && date <= dates[dates.length - 1]; date = addDays(date, 1)) {
    const day = byDate.get(date);
    if (day) day.number = ++number;
    out.push(day ?? { date, number: null, tracks: [] });
  }
  return out;
}

/**
 * The older app's catch-up listed a missed chapter a second time, on a later
 * day or on a day of its own, and left it on the day it was missed too. Here it
 * is one reading, on the day it was moved to, done if either copy was ticked.
 */
function addOldCatchUp(
  days: PlanDay[],
  stored: StoredPlan,
  rowOf: Map<number, ReadingProgressEntry>,
  extra: ExtraDay[],
  tick: (reading: Reading, at: number | undefined, date: string) => void,
): void {
  // Harmony days are ticked by passage, so whole chapters were never moved between them.
  if (stored.days.some((day) => day.harmonySections?.length)) return;
  interface Copy { key: string; chapter: StoredChapter; day: number; date: string; at: number | undefined }
  const copies: Copy[] = [];
  const add = (chapters: StoredChapter[], day: number, date: string) => {
    for (const chapter of chapters ?? []) {
      const at = chapterTickedAt(rowOf.get(day)?.chaptersRead, chapter.book, chapter.chapter);
      copies.push({ key: chapterKey(chapter.book, chapter.chapter), chapter, day, date, at });
    }
  };
  for (const day of days) add(rowOf.get(day.key!)?.catchUpAdjustment?.addedChapters ?? [], day.key!, day.date);
  for (const day of extra) add(day.chapters, day.dayNumber, planDayDateStr(day.date));
  if (!copies.length) return;
  copies.sort((a, b) => a.date.localeCompare(b.date));

  // Each copy goes with the oldest unread one before it.
  const groups = new Map<Reading | Copy, { from: PlanDay | null; copies: Copy[] }>();
  for (const copy of copies) {
    const before = days.flatMap((day) =>
      day.date < copy.date
        ? day.tracks[0].filter((r) => chapterKey(r.book, r.startChapter) === copy.key).map((reading) => ({ day, reading }))
        : [],
    );
    const original = before.find(({ reading }) => !reading.done) ?? before[before.length - 1];
    const group = groups.get(original?.reading ?? copy);
    if (group) group.copies.push(copy);
    else groups.set(original?.reading ?? copy, { from: original?.day ?? null, copies: [copy] });
  }

  for (const [original, { from, copies: listed }] of groups) {
    const read = listed.filter((copy) => copy.at !== undefined).sort((a, b) => a.at! - b.at!)[0];
    const was = from ? (original as Reading) : null;
    // Read on the day it was missed: the copies have nothing left to say.
    if (!read && was?.done) continue;
    const place = read ?? listed[listed.length - 1];
    const reading = chapterReading({ ...place.chapter, moved: true });
    if (!reading) continue;
    reading.ticks = [place, ...listed.filter((copy) => copy !== place)].map((copy): TickRef => ({
      day: copy.day, book: reading.book, chapter: copy.chapter.chapter,
    }));
    if (was?.ticks) reading.ticks.push(...was.ticks);
    tick(reading, read?.at, place.date);
    if (from && was) {
      from.tracks[0] = from.tracks[0].filter((item) => item !== was);
      from.movedAway = (from.movedAway ?? 0) + 1;
    }
    let to = days.find((day) => day.date === place.date);
    if (!to) days.push((to = { date: place.date, key: place.day, number: 0, tracks: [[]] }));
    to.tracks[0].push(reading);
  }
}

// ── Days → saved plan ────────────────────────────────────────────────────

const chaptersIn = (reading: Reading): StoredChapter[] =>
  Array.from({ length: reading.endChapter - reading.startChapter + 1 }, (_, i) => ({
    book: reading.book, chapter: reading.startChapter + i,
  }));
const once = (chapters: StoredChapter[]) => [...new Map(chapters.map((c) => [chapterKey(c.book, c.chapter), c])).values()];

/** Where each reading's tick goes once its plan is saved. */
type Refs = Map<Reading, TickRef>;

/** One day's readings as sections: one for each track, or for each of Robertson's sections. */
function sectionsOf(day: PlanDay, tracks: TrackInfo[], dayNumber: number, refs: Refs): StoredSection[] {
  const out: StoredSection[] = [];
  day.tracks.forEach((readings, track) => {
    for (const reading of readings) {
      const [, number, title] = reading.section?.match(/^§(\S+) (.*)$/s) ?? [];
      // A saved passage keeps the label its tick is under.
      const ref = reading.ticks?.[0];
      const passage: StoredPassage = {
        label: ref && 'label' in ref ? ref.label : passageText(reading),
        book: reading.book,
        startChapter: reading.startChapter,
        startVerse: reading.startVerse,
        endChapter: reading.endChapter,
        endVerse: reading.toEnd ? null : reading.endVerse,
        ...(reading.moved ? { moved: true } : {}),
      };
      // Ticks go by section and label, so the same passage twice in a day needs two sections.
      const id = number ?? tracks[track].id;
      let section: StoredSection | undefined;
      for (let n = 1; !section; n++) {
        const name = n === 1 ? id : `${id}+${n}`;
        const found = out.find((item) => item.section === name && item.track === track);
        if (found?.passages.some((item) => item.label === passage.label)) continue;
        section = found ?? { section: name, title: title ?? tracks[track].label, track, ...(number ? { heading: true } : {}), passages: [], chapter_refs: [] };
        if (!found) out.push(section);
      }
      section.passages.push(passage);
      refs.set(reading, { day: dayNumber, section: section.section, label: passage.label });
      section.chapter_refs = once([...section.chapter_refs!, ...chaptersIn(reading)]);
    }
  });
  return out;
}

/**
 * Days as they are saved. `chapters` keeps an older whole-chapter plan in its
 * own shape. `nextKey` numbers days that catching up added.
 */
export function storeDays(days: PlanDay[], tracks: TrackInfo[], chapters: boolean, nextKey: number) {
  const stored: StoredDay[] = [];
  const emptied: NonNullable<Maker['emptied']> = [];
  const refs: Refs = new Map();
  for (const day of days) {
    if (day.number === null) continue;
    if (!hasReading(day)) {
      if (day.movedAway) emptied.push({ date: day.date, dayNumber: day.key ?? nextKey++, movedAway: day.movedAway });
      continue;
    }
    const readings = dayReadings(day);
    const dayNumber = day.key ?? nextKey++;
    if (chapters) for (const r of readings) refs.set(r, { day: dayNumber, book: r.book, chapter: r.startChapter });
    stored.push({
      date: day.date,
      dayNumber,
      chapters: chapters
        ? readings.map((r) => ({ book: r.book, chapter: r.startChapter, ...(r.moved ? { moved: true } : {}) }))
        : once(readings.flatMap(chaptersIn)),
      ...(chapters ? {} : { harmonySections: sectionsOf(day, tracks, dayNumber, refs) }),
      ...(day.movedAway ? { movedAway: day.movedAway } : {}),
    });
  }
  const totalChapters = stored.reduce((sum, day) => sum + day.chapters.length, 0);
  return {
    days: stored,
    emptied,
    refs,
    totalDays: stored.length,
    totalChapters,
    avgChaptersPerDay: totalChapters / Math.max(1, stored.length),
  };
}

/** YYYY-MM-DD as this device's midnight, the way older plans save their dates. */
const midnight = (date: string) => new Date(`${date}T00:00:00`).toISOString();

export function newStoredPlan(name: string, recipe: Recipe, plan: Plan, now: number): StoredPlan {
  const { emptied: _none, refs: _refs, ...body } = storeDays(plan.days, plan.tracks, false, 1);
  return {
    config: { name, startDate: midnight(recipe.start), endDate: midnight(recipe.end), books: [], ordering: 'harmony' },
    ...body,
    maker: { v: 1, tracks: plan.tracks, weekdays: recipe.weekdays, recipe, revised: now },
  };
}

/** The highest day number a plan has ever used, in its days or its progress. */
export function lastKey(stored: StoredPlan, rows: ReadingProgressEntry[], extra: ExtraDay[]): number {
  let last = 0;
  for (const list of [stored.days, rows, extra, stored.maker?.emptied ?? []]) {
    for (const { dayNumber } of list) last = Math.max(last, dayNumber);
  }
  return last;
}

/** The same plan with its days moved about by catching up (or put back by Undo), and where every tick goes now. */
export function withDays(stored: StoredPlan, view: SavedPlan, days: PlanDay[], nextKey: number, now: number) {
  const chapters = !stored.days.some((day) => day.harmonySections?.length);
  const { emptied, refs, ...body } = storeDays(days, view.plan.tracks, chapters, nextKey);
  const plan: StoredPlan = {
    ...stored,
    ...body,
    maker: { ...stored.maker, v: 1, tracks: view.plan.tracks, weekdays: view.weekdays, revised: now, emptied },
  };
  return { plan, refs };
}

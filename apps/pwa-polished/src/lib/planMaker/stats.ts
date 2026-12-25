/**
 * The plan maker's numbers: everything the screens show about a plan, worked
 * out from its days. Minutes are characters over the reading pace.
 */

import { BIBLE_BOOKS } from '../bibleData';
import { addDays, daysBetween, type PlanDay, type Reading } from './engine';
import { ALL_BOOKS, GROUPS, bookSize, booksInGroup, type Plan } from './recipe';

const sumOf = <T>(items: T[], value: (item: T) => number) => items.reduce((total, item) => total + value(item), 0);

/** Whose minutes to show. 'mine' is the reader's own speed, from the speed test. */
export type Pace = 'aloud' | 'silent' | 'mine';
/** Characters a minute. Aloud is Read Aloud's own estimate; silent is about 240 words. */
const PACES = { aloud: 60 / 0.067, silent: 1270 };

const BIBLE_WORDS = sumOf(ALL_BOOKS, (book) => bookSize(book).words);
/** Turns words a minute into characters a minute, so the whole Bible takes its words over your speed. */
const CHARS_A_WORD = sumOf(ALL_BOOKS, (book) => bookSize(book).chars) / BIBLE_WORDS;

/** Characters a minute. `words` is the reader's own words a minute, or null before the test. */
export const paceOf = (pace: Pace, words: number | null): number =>
  pace === 'mine' ? (words ? words * CHARS_A_WORD : PACES.silent) : PACES[pace];
export const wordsAMinute = (perMinute: number): number => perMinute / CHARS_A_WORD;

export const dayReadings = (day: PlanDay): Reading[] => day.tracks.flat();
export const dayChars = (day: PlanDay): number => sumOf(dayReadings(day), (reading) => reading.chars);
export const hasReading = (day: PlanDay): boolean => day.tracks.some((track) => track.length > 0);

/** Words in part of a book, from the book's own words per character. */
const wordsIn = (reading: Reading): number => {
  const size = bookSize(reading.book);
  return (reading.chars * size.words) / size.chars;
};

// ── A plan before it starts ──────────────────────────────────────────────

export interface BookSpan {
  book: string;
  /** First and last days it is read. */
  first: string;
  last: string;
  /** Reading days it is part of. */
  days: number;
  minutes: number;
}

export interface TrackNumbers {
  id: string;
  label: string;
  chapters: number;
  verses: number;
  minutes: number;
  /** Days that have something from this track. */
  days: number;
  emptyDays: number;
  /** Chapters read over more than one day. */
  splitChapters: number;
}

export interface PlanNumbers {
  readingDays: number;
  calendarDays: number;
  /** Reading days that came out with nothing on them. */
  emptyDays: number;
  minutes: number;
  chapters: number;
  verses: number;
  words: number;
  average: number;
  light: PlanDay | null;
  heavy: PlanDay | null;
  lightMinutes: number;
  heavyMinutes: number;
  splitChapters: number;
  tracks: TrackNumbers[];
  /** How many days fall in each whole number of minutes. */
  spread: Array<{ minutes: number; days: number }>;
  books: BookSpan[];
  milestones: Array<{ label: string; date: string; books: string[] }>;
}

export function planNumbers(plan: Plan, pace: number): PlanNumbers {
  const reading = plan.days.filter((day) => day.number !== null);
  const out: PlanNumbers = {
    readingDays: reading.length,
    calendarDays: plan.days.length,
    emptyDays: 0,
    minutes: 0,
    chapters: 0,
    verses: 0,
    words: 0,
    average: 0,
    light: null,
    heavy: null,
    lightMinutes: 0,
    heavyMinutes: 0,
    splitChapters: 0,
    tracks: plan.tracks.map(({ id, label }) => ({
      id, label, chapters: 0, verses: 0, minutes: 0, days: 0, emptyDays: 0, splitChapters: 0,
    })),
    spread: [],
    books: [],
    milestones: [],
  };
  const spans = new Map<string, BookSpan>();
  const spread = new Map<number, number>();

  for (const day of reading) {
    let dayMinutes = 0;
    const today = new Set<string>();
    day.tracks.forEach((track, t) => {
      const numbers = out.tracks[t];
      if (track.length) numbers.days++;
      else numbers.emptyDays++;
      for (const item of track) {
        const minutes = item.chars / pace;
        dayMinutes += minutes;
        out.words += wordsIn(item);
        numbers.minutes += minutes;
        numbers.verses += item.verses;
        if (item.toEnd && !item.section) numbers.chapters++;
        if (item.split && item.toEnd) numbers.splitChapters++;
        const span = spans.get(item.book);
        if (!span) spans.set(item.book, { book: item.book, first: day.date, last: day.date, days: 1, minutes });
        else {
          span.last = day.date;
          span.minutes += minutes;
          if (!today.has(item.book)) span.days++;
        }
        today.add(item.book);
      }
    });
    if (dayMinutes === 0) out.emptyDays++;
    out.minutes += dayMinutes;
    const rounded = Math.round(dayMinutes);
    spread.set(rounded, (spread.get(rounded) ?? 0) + 1);
    if (!out.light || dayMinutes < out.lightMinutes) [out.light, out.lightMinutes] = [day, dayMinutes];
    if (!out.heavy || dayMinutes > out.heavyMinutes) [out.heavy, out.heavyMinutes] = [day, dayMinutes];
  }

  out.chapters = sumOf(out.tracks, (track) => track.chapters);
  out.verses = sumOf(out.tracks, (track) => track.verses);
  out.splitChapters = sumOf(out.tracks, (track) => track.splitChapters);
  out.average = reading.length ? out.minutes / reading.length : 0;
  out.books = [...spans.values()];
  if (spread.size) {
    const keys = [...spread.keys()];
    for (let m = Math.min(...keys); m <= Math.max(...keys); m++) out.spread.push({ minutes: m, days: spread.get(m) ?? 0 });
  }
  out.milestones = milestones(plan, out, spans, pace);
  return out;
}

/** The days worth looking forward to, in date order. */
function milestones(plan: Plan, numbers: PlanNumbers, spans: Map<string, BookSpan>, pace: number) {
  const out: PlanNumbers['milestones'] = [];
  for (const group of GROUPS) {
    const books = booksInGroup(group.id);
    const read = books.filter((book) => spans.has(book));
    // Only when all of it is in the plan, so "Finish the Law" is always true.
    if (read.length !== books.length) continue;
    const date = read.map((book) => spans.get(book)!.last).sort().pop()!;
    out.push({ label: `Finish ${group.label}`, date, books });
  }
  let read = 0;
  const half = plan.days.find((day) => (read += dayChars(day) / pace) >= numbers.minutes / 2);
  if (half && numbers.readingDays > 1) out.push({ label: 'Halfway', date: half.date, books: [] });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ── A plan being read ────────────────────────────────────────────────────

export type Status = 'off' | 'done' | 'ahead' | 'missed' | 'today' | 'coming' | 'moved';

const allDone = (day: PlanDay) => hasReading(day) && dayReadings(day).every((reading) => reading.done);

/** The day it was finished: when its last reading was ticked. */
const finishedOn = (day: PlanDay) =>
  dayReadings(day).reduce((latest, reading) => (reading.done! > latest ? reading.done! : latest), '');

export function dayStatus(day: PlanDay, today: string): Status {
  if (allDone(day)) return day.date > today ? 'ahead' : 'done';
  if (!hasReading(day)) return day.movedAway ? 'moved' : 'off';
  if (day.date < today) return 'missed';
  return day.date === today ? 'today' : 'coming';
}

/** The day to read now: the oldest one due and unfinished, else today's. */
export function dayToRead(days: PlanDay[], today: string): PlanDay | null {
  return (
    days.find((day) => day.date <= today && hasReading(day) && !allDone(day)) ??
    days.find((day) => day.date === today && hasReading(day)) ??
    null
  );
}
export const nextDay = (days: PlanDay[], today: string): PlanDay | null =>
  days.find((day) => day.date > today && hasReading(day) && !allDone(day)) ?? null;

export interface Progress {
  percent: number;
  minutesRead: number;
  minutesLeft: number;
  versesRead: number;
  versesLeft: number;
  versesToday: number;
  minutesToday: number;
  chaptersRead: number;
  wordsRead: number;
  daysDone: number;
  daysTotal: number;
  /** Finished days less days due: above zero is ahead. Today is only due once it's done. */
  schedule: number;
  missed: PlanDay[];
  streak: number;
  longestStreak: number;
  booksFinished: string[];
  /** Book → share of what the plan reads of it, 0 to 1. */
  bookShare: Map<string, number>;
  /** Most verses read in one day. */
  bestDay: { date: string; verses: number } | null;
  /** Average minutes read per calendar day since the first. */
  pace: number;
  /** When it finishes at that pace, once something is read. */
  finish: string | null;
  complete: boolean;
}

export function planProgress(days: PlanDay[], today: string, pace: number): Progress {
  const reading = days.filter(hasReading);
  const items = reading.flatMap(dayReadings);
  const done = items.filter((item) => item.done);
  const chars = sumOf(items, (item) => item.chars);
  const read = sumOf(done, (item) => item.chars);
  const verses = sumOf(done, (item) => item.verses);

  const byDate = new Map<string, number>();
  for (const item of done) byDate.set(item.done!, (byDate.get(item.done!) ?? 0) + item.verses);
  let bestDay: Progress['bestDay'] = null;
  for (const [date, count] of byDate) if (!bestDay || count > bestDay.verses) bestDay = { date, verses: count };

  const whole = new Map<string, number>();
  const part = new Map<string, number>();
  for (const item of items) {
    whole.set(item.book, (whole.get(item.book) ?? 0) + item.chars);
    if (item.done) part.set(item.book, (part.get(item.book) ?? 0) + item.chars);
  }
  const bookShare = new Map([...whole].map(([book, all]) => [book, (part.get(book) ?? 0) / all]));

  // A day counts toward the streak when it was finished on or before its own
  // date. Today's not being done yet doesn't break it.
  let streak = 0;
  let longest = 0;
  for (const day of days) {
    if (day.date > today) break;
    if (!hasReading(day) && !day.movedAway) continue;
    if (allDone(day) && !day.movedAway && finishedOn(day) <= day.date) longest = Math.max(longest, ++streak);
    else if (day.date !== today) streak = 0;
  }

  const doneDays = reading.filter(allDone).length;
  const due = reading.filter((day) => day.date < today || (day.date === today && allDone(day))).length;
  const firstRead = done.reduce((first, item) => (item.done! < first ? item.done! : first), today);
  const perDay = read ? read / pace / Math.max(1, daysBetween(firstRead, today)) : 0;
  const left = (chars - read) / pace;

  return {
    percent: chars ? (read / chars) * 100 : 0,
    minutesRead: read / pace,
    minutesLeft: left,
    versesRead: verses,
    versesLeft: sumOf(items, (item) => item.verses) - verses,
    versesToday: byDate.get(today) ?? 0,
    minutesToday: sumOf(done.filter((item) => item.done === today), (item) => item.chars) / pace,
    chaptersRead: done.filter((item) => item.toEnd && !item.section).length,
    wordsRead: sumOf(done, wordsIn),
    daysDone: doneDays,
    daysTotal: reading.length,
    schedule: doneDays - due,
    missed: reading.filter((day) => day.date < today && !allDone(day)),
    streak,
    longestStreak: longest,
    booksFinished: BIBLE_BOOKS.map((book) => book.name).filter((book) => bookShare.get(book) === 1),
    bookShare,
    bestDay,
    pace: perDay,
    finish: perDay && left > 0 ? addDays(today, Math.ceil(left / perDay)) : null,
    complete: items.length > 0 && done.length === items.length,
  };
}

/**
 * The plan maker's recipe: everything a person chooses, and nothing else.
 *
 * `makePlan` turns a recipe into days. The same recipe always makes the same
 * plan, shuffles included (they run from `seed`), so a recipe is enough to
 * remake or share one.
 */

import { BIBLE_BOOKS, type BookInfo } from '../bibleData';
import { BIBLE_BOOKS as CORE_BOOKS } from '@projectbible/core';
import { MCHEYNE } from '../../data/mcheyne';
import harmonyData from '../../data/robertson-harmony.json';
import sectionData from './sections.json';
import { addDays, makeDays, toReadings, type Piece, type PlanDay, type TrackInput } from './engine';

// ── The recipe ───────────────────────────────────────────────────────────

export type Arrange = 'side' | 'straight' | 'groups';
export type Order = 'bible' | 'chrono' | 'shuffled';
export type Daily = 'off' | 'order' | 'shuffled';
export type Length = '30d' | '60d' | '90d' | '6m' | '1y' | '2y' | 'custom';

export interface Recipe {
  name: string;
  /** First and last calendar days, YYYY-MM-DD. */
  start: string;
  end: string;
  length: Length;
  /** Sunday first. */
  weekdays: boolean[];
  /** Picked books, Robertson's Gospel Harmony, or M'Cheyne's calendar. */
  source: 'books' | 'harmony' | 'mcheyne';
  /** Canonical names. The order they are read in comes from `order`. */
  books: string[];
  arrange: Arrange;
  order: Order;
  reverse: boolean;
  /** How many times through. */
  times: number;
  psalm: Daily;
  proverb: Daily;
  /** 0 splits chapters freely for even days, 100 never splits one. */
  keep: number;
  /** Even days out by reading time, or by number of chapters (the old way). */
  balance: 'time' | 'count';
  seed: number;
}

export interface TrackInfo {
  id: string;
  label: string;
  /** A day without it is part of the plan, so nothing is said about it. */
  quiet?: boolean;
}

export interface Plan {
  tracks: TrackInfo[];
  days: PlanDay[];
}

// ── Books ────────────────────────────────────────────────────────────────

/** The groups the plan maker shows books in. Labels read in a sentence; `groupTitle` heads a list. */
export const GROUPS: Array<{ id: string; label: string; categories: Array<BookInfo['category']> }> = [
  { id: 'law', label: 'the Law', categories: ['pentateuch'] },
  { id: 'history', label: 'History', categories: ['historical'] },
  { id: 'wisdom', label: 'Wisdom', categories: ['wisdom'] },
  { id: 'prophets', label: 'the Prophets', categories: ['major-prophets', 'minor-prophets'] },
  { id: 'gospels', label: 'the Gospels and Acts', categories: ['gospels', 'acts'] },
  { id: 'letters', label: 'the Letters and Revelation', categories: ['pauline', 'general', 'revelation'] },
];
export const groupTitle = (label: string) => label.replace(/^the /, '');
export const booksInGroup = (id: string): string[] => {
  const group = GROUPS.find((g) => g.id === id);
  return BIBLE_BOOKS.filter((book) => group?.categories.includes(book.category)).map((book) => book.name);
};
export const ALL_BOOKS = BIBLE_BOOKS.map((book) => book.name);
export const OT_BOOKS = BIBLE_BOOKS.filter((book) => book.testament === 'OT').map((book) => book.name);
export const NT_BOOKS = BIBLE_BOOKS.filter((book) => book.testament === 'NT').map((book) => book.name);

type ChapterData = [verses: number, sections: number[]];
interface BookData {
  b: string;
  w: number;
  c: ChapterData[];
}
const BOOKS = new Map((sectionData.books as unknown as BookData[]).map((book) => [book.b, book]));

export interface BookSize {
  chapters: number;
  verses: number;
  words: number;
  chars: number;
}
const SIZES = new Map<string, BookSize>();
export function bookSize(name: string): BookSize {
  let size = SIZES.get(name);
  if (!size) {
    const book = BOOKS.get(name);
    if (!book) throw new Error(`No sections for ${name}`);
    size = { chapters: book.c.length, verses: 0, words: book.w, chars: 0 };
    for (const [verses, sections] of book.c) {
      size.verses += verses;
      for (let i = 1; i < sections.length; i += 2) size.chars += sections[i];
    }
    SIZES.set(name, size);
  }
  return size;
}

/** The app's rough order of events, book by book (core's list says "Psalms"). */
const CHRONO = new Map(
  CORE_BOOKS.map((book) => [book.name === 'Psalms' ? 'Psalm' : book.name, book.chronologicalOrder ?? 0]),
);

// ── Pieces ───────────────────────────────────────────────────────────────

function chapterPieces(book: string, chapter: number): Piece[] {
  const [verses, sections] = BOOKS.get(book)!.c[chapter - 1];
  const out: Piece[] = [];
  for (let i = 0; i < sections.length; i += 2) {
    const startVerse = Math.abs(sections[i]);
    const next = sections[i + 2];
    const endVerse = next === undefined ? verses : Math.abs(next) - 1;
    out.push({
      book,
      startChapter: chapter,
      startVerse,
      endChapter: chapter,
      endVerse,
      verses: endVerse - startVerse + 1,
      chars: sections[i + 1],
      ends: next === undefined,
      soft: next !== undefined && next < 0,
      fromTop: startVerse === 1,
      toEnd: next === undefined,
    });
  }
  return out;
}

interface HarmonySource {
  section: number | string;
  title: string;
  passages: Array<{
    book: string;
    startChapter: number;
    startVerse: number;
    endChapter: number;
    endVerse: number | null;
  }>;
}

function harmonyPieces(): Piece[] {
  const lengths = sectionData.harmony as number[][];
  return (harmonyData as unknown as HarmonySource[]).flatMap((source, s) =>
    source.passages.map((p, i): Piece => {
      const chapters = BOOKS.get(p.book)!.c;
      const lastVerse = chapters[p.endChapter - 1][0];
      const endVerse = p.endVerse ?? lastVerse;
      let verses = endVerse - p.startVerse + 1;
      for (let c = p.startChapter; c < p.endChapter; c++) verses += chapters[c - 1][0];
      return {
        book: p.book,
        startChapter: p.startChapter,
        startVerse: p.startVerse,
        endChapter: p.endChapter,
        endVerse,
        verses,
        chars: lengths[s][i],
        // §128a and §128b are one section in two parts: 184 in all.
        ends: i === source.passages.length - 1 && !String(source.section).endsWith('a'),
        soft: false,
        fromTop: p.startVerse === 1,
        toEnd: endVerse === lastVerse,
        section: `§${source.section} ${source.title}`,
      };
    }),
  );
}

/** Part of a chapter. Where a section is cut, its length is shared out by verses. */
function versePieces(book: string, chapter: number, from: number, to: number): Piece[] {
  return chapterPieces(book, chapter).flatMap((piece) => {
    const startVerse = Math.max(piece.startVerse, from);
    const endVerse = Math.min(piece.endVerse, to);
    if (startVerse > endVerse) return [];
    const upTo = (verse: number) => Math.round((piece.chars * (verse - piece.startVerse)) / piece.verses);
    const toEnd = piece.toEnd && endVerse === piece.endVerse;
    return {
      ...piece,
      startVerse,
      endVerse,
      verses: endVerse - startVerse + 1,
      chars: upTo(endVerse + 1) - upTo(startVerse),
      fromTop: startVerse === 1,
      toEnd,
      ends: toEnd,
    };
  });
}

/**
 * How long a saved passage is. Plans are saved without lengths, so they are
 * looked up when one is opened. `endVerse` null is the end of the chapter.
 * Null for a book or chapter that doesn't exist.
 */
export function passageSize(book: string, startChapter: number, startVerse: number, endChapter: number, endVerse: number | null) {
  const chapters = BOOKS.get(book)?.c;
  if (!chapters?.[startChapter - 1] || !chapters[endChapter - 1]) return null;
  const lastVerse = chapters[endChapter - 1][0];
  const end = Math.min(endVerse ?? lastVerse, lastVerse);
  let verses = 0;
  let chars = 0;
  for (let c = startChapter; c <= endChapter; c++) {
    for (const piece of versePieces(book, c, c === startChapter ? startVerse : 1, c === endChapter ? end : Infinity)) {
      verses += piece.verses;
      chars += piece.chars;
    }
  }
  return { endVerse: end, verses, chars, fromTop: startVerse === 1, toEnd: end === lastVerse };
}

/** "8", "9-10", "36,45", "12:22-51" or "5:1-6:5". */
function passagePieces(book: string, text: string): Piece[] {
  return text.split(',').flatMap((part) => {
    const [first, last = first] = part.split('-');
    const [c1, v1 = 1] = first.split(':').map(Number);
    // After a verse, a lone number is another verse of the same chapter.
    const [c2, v2 = Infinity] = last.includes(':')
      ? last.split(':').map(Number)
      : first.includes(':') ? [c1, Number(last)] : [Number(last)];
    const out: Piece[] = [];
    for (let c = c1; c <= c2; c++) out.push(...versePieces(book, c, c === c1 ? v1 : 1, c === c2 ? v2 : Infinity));
    return out;
  });
}

/** M'Cheyne's readings in the order he set them: four for each of 365 days. */
let calendar: Piece[][] | null = null;
function calendarReadings(): Piece[][] {
  if (calendar) return calendar;
  const lists = MCHEYNE.map(({ books }) =>
    books.flatMap(([book, days]) =>
      days.split(' ').flatMap((day) => {
        const [first, last] = day.split('>').map(Number);
        if (!last) return [passagePieces(book, day)];
        return Array.from({ length: last - first + 1 }, (_, i) => passagePieces(book, String(first + i)));
      }),
    ),
  );
  calendar = lists[0].flatMap((_, day) => lists.map((list) => list[day]));
  return calendar;
}

// ── Orders ───────────────────────────────────────────────────────────────

/** A small seeded random source (mulberry32): the same seed, the same shuffle. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const chaptersOf = (book: string) =>
  Array.from({ length: bookSize(book).chapters }, (_, i) => ({ book, chapter: i + 1 }));

/** A track's pieces in reading order, however many times through. */
function trackPieces(books: string[], recipe: Recipe, salt: number): Piece[] {
  const chosen = new Set(books);
  // Always from the Bible's own order, so picking a book late can't move it.
  const inOrder = ALL_BOOKS.filter((book) => chosen.has(book));
  if (recipe.order === 'chrono') inOrder.sort((a, b) => (CHRONO.get(a) ?? 0) - (CHRONO.get(b) ?? 0));
  const next = random(recipe.seed + salt);
  const out: Piece[] = [];
  for (let time = 0; time < recipe.times; time++) {
    let chapters = inOrder.flatMap(chaptersOf);
    if (recipe.order === 'shuffled') chapters = shuffle(chapters, next);
    else if (recipe.reverse) chapters.reverse();
    for (const { book, chapter } of chapters) out.push(...chapterPieces(book, chapter));
  }
  return out;
}

function dailyPieces(book: string, daily: Daily, seed: number): Piece[] {
  const chapters = chaptersOf(book);
  return (daily === 'shuffled' ? shuffle(chapters, random(seed)) : chapters).flatMap(({ chapter }) =>
    chapterPieces(book, chapter),
  );
}

export function tracksFor(recipe: Recipe): TrackInput[] {
  const tracks: TrackInput[] = [];
  const add = (id: string, label: string, books: string[]) => {
    if (books.length) tracks.push({ id, label, pieces: trackPieces(books, recipe, tracks.length * 101) });
  };
  if (recipe.source === 'harmony') {
    tracks.push({ id: 'harmony', label: 'Gospel Harmony', pieces: harmonyPieces() });
  } else if (recipe.source === 'books') {
    const chosen = new Set(recipe.books);
    const of = (books: string[]) => books.filter((book) => chosen.has(book));
    if (recipe.arrange === 'side') {
      add('ot', 'Old Testament', of(OT_BOOKS));
      add('nt', 'New Testament', of(NT_BOOKS));
    } else if (recipe.arrange === 'groups') {
      for (const group of GROUPS) add(group.id, groupTitle(group.label), of(booksInGroup(group.id)));
    } else {
      add('all', 'Reading', of(ALL_BOOKS));
    }
  }
  if (recipe.psalm !== 'off') {
    tracks.push({
      id: 'psalm',
      label: 'A psalm a day',
      pieces: dailyPieces('Psalm', recipe.psalm, recipe.seed + 7001),
      daily: true,
    });
  }
  if (recipe.proverb !== 'off') {
    tracks.push({
      id: 'proverb',
      label: 'A chapter of Proverbs a day',
      pieces: dailyPieces('Proverbs', recipe.proverb, recipe.seed + 7002),
      daily: true,
    });
  }
  return tracks;
}

/** Characters in the whole plan, not counting the daily extras. */
export function mainChars(recipe: Recipe): number {
  if (recipe.source === 'mcheyne') return calendarReadings().flat().reduce((total, piece) => total + piece.chars, 0);
  if (recipe.source === 'harmony') return (sectionData.harmony as number[][]).flat().reduce((a, b) => a + b, 0);
  return recipe.books.reduce((total, book) => total + bookSize(book).chars, 0) * recipe.times;
}

/**
 * Puts M'Cheyne's calendar on the reading days. Over 365 days it is his own
 * calendar exactly. Over any other number, the same readings in the same order
 * are dealt out evenly: over two years that is two a day, his own suggestion for
 * anyone who finds four too many.
 */
function addCalendar(days: PlanDay[]): TrackInfo[] {
  const lists = MCHEYNE.length;
  const readings = calendarReadings();
  let open = days.filter((day) => day.number !== null);
  // His year has no February 29. Taking it off keeps every date his.
  const common = open.filter((day) => !day.date.endsWith('-02-29'));
  if (common.length < open.length && common.length && common.length % 365 === 0) {
    for (const day of open) if (!common.includes(day)) Object.assign(day, { number: null, tracks: [] });
    open = common;
    open.forEach((day, d) => (day.number = d + 1));
  }
  for (const day of open) day.tracks.unshift(...MCHEYNE.map(() => []));
  open.forEach((day, d) => {
    const upTo = (n: number) => Math.ceil((n * readings.length) / open.length);
    for (let i = upTo(d); i < upTo(d + 1); i++) day.tracks[i % lists].push(...toReadings(readings[i]));
  });
  return MCHEYNE.map(({ id, label }) => ({ id, label, quiet: true }));
}

export function makePlan(recipe: Recipe, length: number): Plan {
  const tracks = tracksFor(recipe);
  const plan: Plan = {
    tracks: tracks.map(({ id, label }) => ({ id, label })),
    days: makeDays({
      start: recipe.start,
      length,
      weights: recipe.weekdays.map((on) => (on ? 1 : 0)),
      tracks,
      keep: recipe.keep,
      byCount: recipe.balance === 'count',
    }),
  };
  if (recipe.source === 'mcheyne') plan.tracks.unshift(...addCalendar(plan.days));
  return plan;
}

// ── Lengths ──────────────────────────────────────────────────────────────

/** The last day of a plan of this length: a year from January 1 ends December 31. */
export function lastDay(start: string, length: Exclude<Length, 'custom'>): string {
  const fixed = { '30d': 30, '60d': 60, '90d': 90, '6m': 0, '1y': 0, '2y': 0 }[length];
  if (fixed) return addDays(start, fixed - 1);
  const months = length === '6m' ? 6 : length === '1y' ? 12 : 24;
  const [y, m, d] = start.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const same = new Date(Date.UTC(y, m - 1 + months, Math.min(d, daysInMonth)));
  return addDays(same.toISOString().slice(0, 10), -1);
}

export function newRecipe(start: string): Recipe {
  return {
    name: '',
    start,
    end: lastDay(start, '1y'),
    length: '1y',
    weekdays: new Array(7).fill(true),
    source: 'books',
    books: [...ALL_BOOKS],
    arrange: 'side',
    order: 'bible',
    reverse: false,
    times: 1,
    psalm: 'off',
    proverb: 'off',
    keep: 0,
    balance: 'time',
    seed: 1,
  };
}

// ── Ready-made plans ─────────────────────────────────────────────────────

export interface Preset {
  id: string;
  name: string;
  about: string;
  /** Days long, or a named length. */
  length: Exclude<Length, 'custom'> | number;
  set: Partial<Recipe>;
}

const GOSPELS = ['Matthew', 'Mark', 'Luke', 'John'];
const HARMONY: Partial<Recipe> = { source: 'harmony', keep: 100 };

export const PRESETS: Preset[] = [
  { id: 'side', name: 'Old and New together', about: 'Some of each every day, finishing together', length: '1y', set: {} },
  { id: 'bible', name: 'Bible in 1 year', about: 'Genesis straight through to Revelation', length: '1y', set: { arrange: 'straight' } },
  { id: 'chrono', name: 'Chronological', about: 'Books in the order things happened, 1 year', length: '1y', set: { arrange: 'straight', order: 'chrono' } },
  { id: 'groups', name: 'A bit of everything', about: 'Law, History, Wisdom, Prophets, Gospels and Letters each day', length: '1y', set: { arrange: 'groups' } },
  { id: 'mcheyne', name: "M'Cheyne", about: 'Four readings a day: Old Testament once, New Testament and Psalms twice', length: '1y', set: { source: 'mcheyne' } },
  { id: 'nt', name: 'New Testament', about: 'Matthew to Revelation in 90 days', length: '90d', set: { books: NT_BOOKS } },
  { id: 'gospels', name: 'Gospels', about: 'Matthew, Mark, Luke and John in 30 days', length: '30d', set: { books: GOSPELS } },
  { id: 'wisdom', name: 'Psalms and Proverbs', about: 'All 181 chapters in 150 days', length: 150, set: { books: ['Psalm', 'Proverbs'], arrange: 'straight' } },
  { id: 'bible90', name: 'Bible in 90 days', about: 'The whole Bible, fast', length: '90d', set: { arrange: 'straight' } },
  { id: 'harmony30', name: 'Gospel Harmony, 30 days', about: 'The four Gospels as one story', length: '30d', set: HARMONY },
  { id: 'harmony60', name: 'Gospel Harmony, 60 days', about: 'The four Gospels as one story', length: '60d', set: HARMONY },
  { id: 'harmony90', name: 'Gospel Harmony, 90 days', about: 'The four Gospels as one story', length: '90d', set: HARMONY },
  { id: 'harmony184', name: 'Gospel Harmony, 184 days', about: 'One section a day', length: 184, set: { ...HARMONY, balance: 'count' } },
];

export function fromPreset(preset: Preset, start: string, seed: number): Recipe {
  const recipe = { ...newRecipe(start), ...preset.set, name: preset.name, seed };
  if (typeof preset.length === 'number') {
    return { ...recipe, length: 'custom', end: addDays(start, preset.length - 1) };
  }
  return { ...recipe, length: preset.length, end: lastDay(start, preset.length) };
}

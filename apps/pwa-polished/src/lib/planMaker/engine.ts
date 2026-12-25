/**
 * The plan maker's engine: shares reading out over days.
 *
 * A plan is one or more TRACKS read side by side (Old Testament, New
 * Testament, a psalm a day). Every track runs from the first reading day to
 * the last, so they all finish together. Days are evened out by how long they
 * take to read.
 *
 * `keep` is the one dial, and both of its ends are absolute. At 0 chapters are
 * split wherever it makes the days even: at section headings, or at the end of
 * a sentence inside a very long section. At 100 no chapter is ever split, and
 * the days come out as uneven as the chapters are. In between, each step takes
 * away more splits, and the first ones to go are those the days miss least. So
 * most of the splits go early (the share left is the square of what is left of
 * the dial), which is what makes the minutes spread out steadily.
 *
 * Pure code: no storage, no clock, no screen. The same input always gives the
 * same plan. recipe.ts turns a person's choices into this input.
 *
 * How the days are chosen: each track is a list of pieces in reading order,
 * and `fitTrack` tries every sensible place to end each day, keeping the whole
 * list with the lowest score. A day scores worse the further it is from its
 * fair share and the further the track has drifted from its schedule, plus a
 * charge for stopping partway through a chapter. `fitWithSplits` finds the
 * charge that leaves the number of splits asked for.
 */

// ── What goes in ─────────────────────────────────────────────────────────

/** The smallest thing a day can be given. */
export interface Piece {
  book: string;
  startChapter: number;
  startVerse: number;
  endChapter: number;
  endVerse: number;
  verses: number;
  chars: number;
  /** Ends its chapter (or harmony section), so stopping after it splits nothing. */
  ends: boolean;
  /** Stopping after it breaks off inside a section, at the end of a sentence. */
  soft: boolean;
  /** This piece starts at verse 1, and finishes the chapter's last verse. */
  fromTop: boolean;
  toEnd: boolean;
  /** Gospel Harmony: the section this passage belongs to. */
  section?: string;
}

export interface TrackInput {
  id: string;
  label: string;
  pieces: Piece[];
  /** One whole unit every reading day, going round again when it runs out. */
  daily?: boolean;
}

export interface PlanInput {
  /** First calendar day, YYYY-MM-DD. */
  start: string;
  /** Calendar days from first to last, both counted. */
  length: number;
  /** How much to read on each weekday, Sunday first. 0 is a day off. */
  weights: number[];
  tracks: TrackInput[];
  /** 0 splits chapters freely for even days, 100 never splits one. */
  keep: number;
  /** Even out the number of whole chapters instead of the time they take. */
  byCount?: boolean;
}

// ── What comes out ───────────────────────────────────────────────────────

/** One thing to tick off: a chapter, or the part of one a day was given. */
export interface Reading {
  book: string;
  startChapter: number;
  startVerse: number;
  endChapter: number;
  endVerse: number;
  fromTop: boolean;
  toEnd: boolean;
  verses: number;
  chars: number;
  /** The rest of its chapter is read on another day. */
  split: boolean;
  section?: string;
  /** The day it was ticked off, YYYY-MM-DD. */
  done?: string;
  /** The moment it was ticked off, in a plan read from the app. */
  doneAt?: number;
  /** Where the app keeps its tick. More than one when an old catch-up listed it on two days. */
  ticks?: TickRef[];
  /** Moved here from an earlier day to catch up. */
  moved?: boolean;
}

/** One tick in the app's progress rows: a whole chapter, or a passage of a section. */
export type TickRef =
  | { day: number; book: string; chapter: number }
  | { day: number; section: number | string; label: string };

export interface PlanDay {
  /** YYYY-MM-DD. */
  date: string;
  /** The day number its progress is saved under. It never changes, though `number` can. */
  key?: number;
  /** Reading day number from 1, or null on a day off. */
  number: number | null;
  /** One list per track, in the plan's order. Empty on a day off. */
  tracks: Reading[][];
  /** Readings that were moved to later days to catch up. */
  movedAway?: number;
}

// ── Sharing pieces out over the days ─────────────────────────────────────

/** How much falling behind or running ahead counts, next to an uneven day. */
const DRIFT = 0.06;
/** What a soft stop costs over one at a heading, in fair shares squared. */
const SOFT = 0.01;

interface Fit {
  /** Where each day ends, as a count of pieces used so far. */
  ends: number[];
  /** Days that stop partway through a chapter. */
  splits: number;
}

/**
 * `targets` is each day's fair share in characters and adds up to the whole
 * track. `charge` is what a split costs, in fair shares squared. The first and
 * last days always get something, so tracks start and finish together; any
 * other day may come out empty when chapters are longer than a day's share.
 */
function fitTrack(pieces: Piece[], targets: number[], charge: number): Fit {
  const days = targets.length;
  const count = pieces.length;
  const read = new Float64Array(count + 1);
  let longestUnit = 0;
  let unit = 0;
  for (let i = 0; i < count; i++) {
    read[i + 1] = read[i] + pieces[i].chars;
    unit += pieces[i].chars;
    if (pieces[i].ends) {
      longestUnit = Math.max(longestUnit, unit);
      unit = 0;
    }
  }
  const total = read[count];
  const share = total / days;
  /** The cost of stopping after piece i - 1, in characters squared. */
  const stop = new Float64Array(count + 1);
  for (let i = 1; i <= count; i++) {
    const piece = pieces[i - 1];
    if (!piece.ends) stop[i] = (charge + (piece.soft ? SOFT : 0)) * share * share;
  }

  // Only end points near the schedule are tried. If that leaves no way
  // through, look twice as far and try again; past the total it is every one.
  for (let reach = longestUnit * 1.5 + share * 0.5; ; reach *= 2) {
    const ends = tryFit(reach);
    if (ends) {
      let splits = 0;
      ends.forEach((end, day) => {
        if (end > (day ? ends[day - 1] : 0) && !pieces[end - 1].ends) splits++;
      });
      return { ends, splits };
    }
    if (reach > total * 2) throw new Error('No way to share out this track');
  }

  function tryFit(reach: number): number[] | null {
    const lows: number[] = [];
    const froms: Int32Array[] = [];
    let prevLow = 0;
    let prevCost = new Float64Array([0]);
    let scheduled = 0;
    let low = 0;
    let high = 0;

    for (let day = 0; day < days; day++) {
      scheduled += targets[day];
      const last = day === days - 1;
      while (low < count && read[low] < scheduled - reach) low++;
      while (high < count && read[high + 1] <= scheduled + reach) high++;
      let from = day === 0 ? Math.max(low, 1) : low;
      let to = Math.max(high, from);
      // Leave at least one piece for the last day.
      if (!last) to = Math.min(to, count - 1);
      else from = to = count;
      if (from > to) return null;

      const cost = new Float64Array(to - from + 1).fill(Infinity);
      const best = new Int32Array(to - from + 1).fill(-1);
      const needsOne = day === 0 || last;
      let any = false;
      for (let end = from; end <= to; end++) {
        const drift = read[end] - scheduled;
        const drifted = DRIFT * drift * drift;
        const latest = Math.min(needsOne ? end - 1 : end, prevLow + prevCost.length - 1);
        for (let begin = prevLow; begin <= latest; begin++) {
          const before = prevCost[begin - prevLow];
          if (before === Infinity) continue;
          const off = read[end] - read[begin] - targets[day];
          // A split is charged on the day that stops there, not again on an
          // empty day after it.
          const score = before + off * off + drifted + (end === begin ? 0 : stop[end]);
          if (score < cost[end - from]) {
            cost[end - from] = score;
            best[end - from] = begin;
            any = true;
          }
        }
      }
      if (!any) return null;
      lows.push(from);
      froms.push(best);
      prevLow = from;
      prevCost = cost;
    }

    const ends = new Array<number>(days);
    let end = count;
    for (let day = days - 1; day >= 0; day--) {
      ends[day] = end;
      end = froms[day][end - lows[day]];
    }
    return ends;
  }
}

/** Pieces joined back into whole chapters or sections. */
function wholeUnits(pieces: Piece[]): { units: Piece[]; ends: number[] } {
  const units: Piece[] = [];
  const ends: number[] = [];
  let chars = 0;
  pieces.forEach((piece, i) => {
    chars += piece.chars;
    if (!piece.ends) return;
    units.push({ ...piece, chars });
    ends.push(i + 1);
    chars = 0;
  });
  return { units, ends };
}

/**
 * The fit with the right number of splits for `keep`. Raising the charge can
 * only ever lower the number of splits, so the right charge is found by
 * halving. At 100 the pieces are whole chapters, and there is nothing to split.
 */
function fitWithSplits(pieces: Piece[], targets: number[], keep: number): number[] {
  // Fewer whole chapters than the first and last day need: split anyway.
  const { units, ends } = wholeUnits(pieces);
  if (keep >= 100 && units.length >= Math.min(2, targets.length)) {
    return fitTrack(units, targets, 0).ends.map((end) => (end ? ends[end - 1] : 0));
  }
  const free = fitTrack(pieces, targets, 0);
  if (keep <= 0 || free.splits === 0) return free.ends;

  const wanted = Math.round(free.splits * (1 - keep / 100) ** 2);
  let low = 0;
  let high = 0.05;
  let best = free;
  let fit = fitTrack(pieces, targets, high);
  const consider = (candidate: Fit) => {
    if (Math.abs(candidate.splits - wanted) < Math.abs(best.splits - wanted)) best = candidate;
  };
  consider(fit);
  for (let i = 0; i < 12 && fit.splits > wanted; i++) {
    low = high;
    high *= 4;
    fit = fitTrack(pieces, targets, high);
    consider(fit);
  }
  for (let i = 0; i < 9 && best.splits !== wanted; i++) {
    const middle = (low + high) / 2;
    fit = fitTrack(pieces, targets, middle);
    consider(fit);
    if (fit.splits > wanted) low = middle;
    else high = middle;
  }
  return best.ends;
}

/** Pieces of one chapter joined into one thing to tick off. */
export function toReadings(pieces: Piece[]): Reading[] {
  const out: Reading[] = [];
  for (const piece of pieces) {
    const open = out[out.length - 1];
    if (
      open &&
      !piece.section &&
      open.book === piece.book &&
      open.endChapter === piece.startChapter &&
      open.endVerse + 1 === piece.startVerse
    ) {
      open.endVerse = piece.endVerse;
      open.toEnd = piece.toEnd;
      open.verses += piece.verses;
      open.chars += piece.chars;
      open.split = !(open.fromTop && open.toEnd);
      continue;
    }
    const { ends: _ends, soft: _soft, ...reading } = piece;
    out.push({ ...reading, split: !piece.section && !(piece.fromTop && piece.toEnd) });
  }
  return out;
}

// ── Dates ────────────────────────────────────────────────────────────────
// Counted in UTC, so a clock change can never add or drop a day.

const DAY_MS = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar days from one date to another, both counted. */
export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

// ── Making the plan ──────────────────────────────────────────────────────

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function makeDays(input: PlanInput): PlanDay[] {
  const days: PlanDay[] = [];
  const reading: PlanDay[] = [];
  const weights: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const date = addDays(input.start, i);
    const weight = input.weights[weekdayOf(date)] ?? 1;
    const day: PlanDay = { date, number: null, tracks: [] };
    if (weight > 0) {
      day.number = reading.push(day);
      day.tracks = input.tracks.map(() => []);
      weights.push(weight);
    }
    days.push(day);
  }
  if (reading.length === 0) return days;

  const allWeight = sum(weights);
  const taken = new Array<number>(reading.length).fill(0);
  let given = 0;
  const give = (t: number, d: number, pieces: Piece[]) => {
    reading[d].tracks[t] = toReadings(pieces);
    const chars = sum(pieces.map((piece) => piece.chars));
    taken[d] += chars;
    given += chars;
  };

  // A chapter every day comes first: the rest is fitted around it.
  const fitted: Array<{ t: number; pieces: Piece[]; chars: number }> = [];
  input.tracks.forEach((track, t) => {
    if (track.pieces.length === 0) return;
    if (!track.daily) {
      fitted.push({ t, pieces: track.pieces, chars: sum(track.pieces.map((piece) => piece.chars)) });
      return;
    }
    const { ends } = wholeUnits(track.pieces);
    reading.forEach((_, d) => {
      const unit = d % ends.length;
      give(t, d, track.pieces.slice(unit ? ends[unit - 1] : 0, ends[unit]));
    });
  });

  // Then smallest track first. It has the fewest places to stop, so its days
  // come out the least even; each larger track is fitted around what is
  // already there, which is what makes the day as a whole come out even.
  for (const { t, pieces, chars } of fitted.sort((a, b) => a.chars - b.chars)) {
    if (input.byCount) {
      const { units, ends } = wholeUnits(pieces);
      let from = 0;
      fitTrack(
        units.map((unit) => ({ ...unit, chars: 1 })),
        weights.map((weight) => (units.length * weight) / allWeight),
        0,
      ).ends.forEach((unit, d) => {
        const end = unit ? ends[unit - 1] : 0;
        give(t, d, pieces.slice(from, end));
        from = end;
      });
      continue;
    }
    const targets = weights.map((weight, d) =>
      Math.max(0, ((given + chars) * weight) / allWeight - taken[d]),
    );
    // A day already over its share leaves the rest a little too much: scale back.
    const wanted = sum(targets);
    for (let d = 0; d < targets.length; d++) {
      targets[d] = wanted > 0 ? (targets[d] * chars) / wanted : chars / targets.length;
    }
    let from = 0;
    fitWithSplits(pieces, targets, input.keep).forEach((end, d) => {
      give(t, d, pieces.slice(from, end));
      from = end;
    });
  }
  return days;
}

/**
 * Share readings that already exist out over a list of days, evenly by length.
 * Used to catch up. `loads` is what each day already holds, in characters.
 */
export function shareOut(readings: Reading[], days: number, loads?: number[]): Reading[][] {
  if (readings.length === 0 || days === 0) return Array.from({ length: days }, () => []);
  if (readings.length < 2 || days < 2) {
    return Array.from({ length: days }, (_, d) => (d === 0 ? readings : []));
  }
  const chars = sum(readings.map((reading) => reading.chars));
  const held = loads ?? new Array<number>(days).fill(0);
  const even = (chars + sum(held)) / days;
  const targets = held.map((load) => Math.max(0, even - load));
  const wanted = sum(targets);
  const pieces = readings.map((reading): Piece => ({ ...reading, ends: true, soft: false }));
  const { ends } = fitTrack(
    pieces,
    targets.map((target) => (wanted > 0 ? (target * chars) / wanted : chars / days)),
    0,
  );
  return ends.map((end, d) => readings.slice(d ? ends[d - 1] : 0, end));
}

// ── Words ────────────────────────────────────────────────────────────────

/** An unbroken stretch of one book: what a day's readings look like joined up. */
export type Passage = Pick<
  Reading,
  'book' | 'startChapter' | 'startVerse' | 'endChapter' | 'endVerse' | 'fromTop' | 'toEnd' | 'chars'
>;

export function joinReadings(readings: Reading[]): Passage[] {
  const out: Passage[] = [];
  for (const reading of readings) {
    const open = out[out.length - 1];
    const follows =
      open &&
      !reading.section &&
      open.book === reading.book &&
      (open.toEnd
        ? reading.fromTop && reading.startChapter === open.endChapter + 1
        : reading.startChapter === open.endChapter && reading.startVerse === open.endVerse + 1);
    if (follows) {
      open.endChapter = reading.endChapter;
      open.endVerse = reading.endVerse;
      open.toEnd = reading.toEnd;
      open.chars += reading.chars;
    } else {
      out.push({ ...reading });
    }
  }
  return out;
}

/** "2:4–3:24", "12–13", "14:1–21". The book's name is left to the caller. */
export function passageRange(passage: Omit<Passage, 'chars'>): string {
  const { startChapter: c1, startVerse: v1, endChapter: c2, endVerse: v2 } = passage;
  if (passage.fromTop && passage.toEnd) return c1 === c2 ? `${c1}` : `${c1}–${c2}`;
  if (c1 === c2) return v1 === v2 ? `${c1}:${v1}` : `${c1}:${v1}–${v2}`;
  return `${c1}:${v1}–${c2}:${v2}`;
}

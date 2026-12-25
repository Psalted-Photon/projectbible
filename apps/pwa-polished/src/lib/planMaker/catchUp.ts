/**
 * Ways to catch up a plan that has fallen behind. Each takes the plan's days
 * and gives back new ones, so a choice can be looked at before it is made and
 * undone after. Readings already ticked never move.
 */

import { addDays, shareOut, weekdayOf, type PlanDay, type Reading } from './engine';
import { dayChars, dayReadings, hasReading } from './stats';

export type CatchUpWay = 'balance' | 'spread' | 'own' | 'push';

export const CATCH_UP_WAYS: Array<{ id: CatchUpWay; label: string; about: string }> = [
  { id: 'balance', label: 'Even it all out', about: 'Shares everything left over every day left. Same finish date, a little more each day.' },
  { id: 'spread', label: 'A few extra a day', about: 'Adds the missed readings to the next days, a set number at a time. Same finish date.' },
  { id: 'own', label: 'Days of their own', about: 'Puts the missed readings on your days off, or after the end if you have none.' },
  { id: 'push', label: 'Move the finish date', about: 'Picks up where you left off. Every day stays the same size.' },
];

const copy = (days: PlanDay[]): PlanDay[] => structuredClone(days);
const unread = (day: PlanDay) => dayReadings(day).filter((reading) => !reading.done);

/** Reading day numbers, counted again from the start. */
function renumber(days: PlanDay[]): PlanDay[] {
  let number = 0;
  for (const day of days) if (day.number !== null) day.number = ++number;
  return days;
}

/** Take the unread readings off the missed days. One list per missed day, still by track. */
function takeMissed(days: PlanDay[], today: string): Reading[][][] {
  const out: Reading[][][] = [];
  for (const day of days) {
    if (day.date >= today || !hasReading(day)) continue;
    const left = unread(day).length;
    if (!left) continue;
    out.push(day.tracks.map((track) => track.filter((reading) => !reading.done).map((reading) => ({ ...reading, moved: true }))));
    day.tracks = day.tracks.map((track) => track.filter((reading) => reading.done));
    day.movedAway = (day.movedAway ?? 0) + left;
  }
  return out;
}

/** Days from today on that can still take readings: not one that's already finished. */
const openDays = (days: PlanDay[], today: string) =>
  days.filter((day) => day.number !== null && day.date >= today && (!hasReading(day) || unread(day).length > 0));

/** New days after the last one, on the weekdays the plan reads. */
function addAfter(days: PlanDay[], weekdays: boolean[], today: string, tracks: number): PlanDay {
  const last = days[days.length - 1].date;
  let date = addDays(last < today ? today : last, 1);
  while (last < today && addDays(days[days.length - 1].date, 1) < date) {
    days.push({ date: addDays(days[days.length - 1].date, 1), number: null, tracks: [] });
  }
  while (!weekdays[weekdayOf(date)]) {
    days.push({ date, number: null, tracks: [] });
    date = addDays(date, 1);
  }
  const day: PlanDay = { date, number: 0, tracks: Array.from({ length: tracks }, () => []) };
  days.push(day);
  return day;
}

export function catchUp(
  source: PlanDay[],
  today: string,
  way: CatchUpWay,
  options: { perDay: number; weekdays: boolean[]; tracks: number },
): PlanDay[] {
  const days = copy(source);
  const { perDay, weekdays, tracks } = options;
  // Past the plan's last day there is nothing left to even out over.
  if (way === 'balance' && !openDays(days, today).length) way = 'push';

  if (way === 'push') {
    // Every unfinished day's readings, in order, onto the next reading days.
    const missed = takeMissed(days, today);
    if (!missed.length) return days;
    const open = openDays(days, today);
    const waiting = [...missed];
    for (const day of open) {
      waiting.push(day.tracks.map((track) => track.filter((reading) => !reading.done)));
      day.tracks = day.tracks.map((track) => track.filter((reading) => reading.done));
    }
    waiting
      .filter((load) => load.some((track) => track.length))
      .forEach((load, i) => {
        const day = open[i] ?? addAfter(days, weekdays, today, tracks);
        load.forEach((track, t) => day.tracks[t].push(...track));
      });
    return renumber(days);
  }

  const missed = takeMissed(days, today);
  if (!missed.length) return days;
  const byTrack = Array.from({ length: tracks }, (_, t) => missed.flatMap((load) => load[t]));

  if (way === 'balance') {
    const open = openDays(days, today);
    const left = byTrack.map((track, t) => [
      ...track,
      ...open.flatMap((day) => day.tracks[t].filter((reading) => !reading.done)),
    ]);
    for (const day of open) day.tracks = day.tracks.map((track) => track.filter((reading) => reading.done));
    // Smallest track first, each larger one fitted around it (as in makeDays).
    const order = left
      .map((readings, t) => ({ t, readings, chars: readings.reduce((sum, r) => sum + r.chars, 0) }))
      .sort((a, b) => a.chars - b.chars);
    for (const { t, readings } of order) {
      shareOut(readings, open.length, open.map(dayChars)).forEach((share, d) => open[d].tracks[t].push(...share));
    }
    return renumber(days);
  }

  // Missed readings in the order they were due, a few to a day.
  const waiting = missed.flatMap((load) => load.flatMap((track, t) => track.map((reading) => ({ reading, t }))));
  const give = (day: PlanDay) => {
    for (const { reading, t } of waiting.splice(0, perDay)) day.tracks[t].push(reading);
  };
  if (way === 'spread') {
    for (const day of openDays(days, today)) if (waiting.length) give(day);
  } else {
    for (const day of days) {
      if (!waiting.length) break;
      if (day.number !== null || day.date < today) continue;
      day.number = 0;
      day.tracks = Array.from({ length: tracks }, () => []);
      give(day);
    }
  }
  while (waiting.length) give(addAfter(days, weekdays, today, tracks));
  return renumber(days);
}

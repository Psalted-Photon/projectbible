/** How the plan maker writes dates, times and passages. */

import { bookTitle } from '../bibleData';
import { passageRange, type Passage } from './engine';

const write = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(new Date(`${date}T00:00:00Z`));

export const longDate = (date: string) =>
  write(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const shortDate = (date: string) => write(date, { month: 'short', day: 'numeric', year: 'numeric' });
export const dayDate = (date: string) => write(date, { weekday: 'short', month: 'short', day: 'numeric' });
export const monthName = (date: string) => write(date, { month: 'long', year: 'numeric' });
export const monthLabel = (date: string, withYear: boolean) =>
  write(date, withYear ? { month: 'short', year: 'numeric' } : { month: 'short' });

export function minutesText(minutes: number): string {
  const n = Math.round(minutes);
  if (minutes === 0) return '0 min';
  if (n < 1) return 'under 1 min';
  if (n < 60) return `${n} min`;
  const hours = Math.floor(n / 60);
  return `${hours.toLocaleString('en-US')} hr${n % 60 && hours < 100 ? ` ${n % 60} min` : ''}`;
}

/** "About 12 min a day" when days are all much alike, "7 to 16 min a day" when they aren't. */
export function minutesADay(light: number, heavy: number, average: number): string {
  const low = Math.round(light);
  const high = Math.round(heavy);
  if (high - low <= Math.max(2, average * 0.1)) return `About ${minutesText(average)} a day`;
  return high < 60 ? `${low} to ${high} min a day` : `${minutesText(light)} to ${minutesText(heavy)} a day`;
}

export const number = (n: number) => Math.round(n).toLocaleString('en-US');
export const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${Math.round(n) === 1 ? one : many}`;

/** "Psalm 23" for one chapter, "Psalms 23–25" for several. */
export function passageText(passage: Omit<Passage, 'chars'>): string {
  const book = passage.startChapter === passage.endChapter ? passage.book : bookTitle(passage.book);
  return `${book} ${passageRange(passage)}`;
}

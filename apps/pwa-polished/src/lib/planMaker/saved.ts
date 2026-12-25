/** A plan someone has started, and the files it can be saved out as. */

import type { Plan, Recipe } from './recipe';
import { dayReadings, hasReading, planProgress } from './stats';
import { number, passageText, shortDate } from './words';

export interface SavedPlan {
  id: string;
  name: string;
  /** Days of the week it reads, Sunday first. */
  weekdays: boolean[];
  /** The choices it was made from. Plans from before the plan maker have none. */
  recipe?: Recipe;
  plan: Plan;
  /** YYYY-MM-DD, set when every reading is ticked. */
  finished?: string;
}

/** A name for a plan nobody named: what it reads. */
export function defaultName(recipe: Recipe): string {
  if (recipe.name.trim()) return recipe.name.trim();
  if (recipe.source === 'harmony') return 'Gospel Harmony';
  if (recipe.source === 'mcheyne') return "M'Cheyne";
  if (recipe.books.length === 66) return recipe.order === 'chrono' ? 'Chronological Bible' : 'Whole Bible';
  if (recipe.books.length === 1) return recipe.books[0];
  return 'My plan';
}

/** Books in the order the plan first reaches them. */
export const planBooks = (plan: Plan): string[] => [
  ...new Set(plan.days.flatMap((day) => dayReadings(day).map((reading) => reading.book))),
];

const timeline = (saved: SavedPlan) =>
  saved.plan.days.filter(hasReading).map((day) => {
    const readings = dayReadings(day);
    const finished = readings.every((reading) => reading.done)
      ? readings.map((reading) => reading.done!).sort().pop()!
      : null;
    return { day: day.number, date: day.date, finished, readings: readings.map(passageText) };
  });

export function planJson(saved: SavedPlan, today: string, pace: number): File {
  const { bookShare: _share, missed, ...progress } = planProgress(saved.plan.days, today, pace);
  const body = { name: saved.name, exported: today, recipe: saved.recipe, progress: { ...progress, missedDays: missed.length }, timeline: timeline(saved) };
  return new File([JSON.stringify(body, null, 2)], `reading-plan-${saved.id}.json`, { type: 'application/json' });
}

export function planMarkdown(saved: SavedPlan, today: string, pace: number): File {
  const progress = planProgress(saved.plan.days, today, pace);
  const lines = [
    `# ${saved.name}`,
    '',
    `Exported ${shortDate(today)}`,
    '',
    `- Days finished: ${progress.daysDone} of ${progress.daysTotal}`,
    `- Verses read: ${number(progress.versesRead)}`,
    `- Verses left: ${number(progress.versesLeft)}`,
    `- Complete: ${Math.floor(progress.percent)}%`,
    '',
    '| Day | Date | Reading | Finished |',
    '| --- | --- | --- | --- |',
    ...timeline(saved).map((d) => `| ${d.day} | ${shortDate(d.date)} | ${d.readings.join(', ')} | ${d.finished ? shortDate(d.finished) : ''} |`),
    '',
  ];
  return new File([lines.join('\n')], `reading-plan-${saved.id}.md`, { type: 'text/markdown' });
}

/**
 * The reading plans active on this device, and what each is called.
 *
 * The Reading Plan screen and the Auto-Read Alarm's "What to read" menu both
 * list plans from here, so a plan has the same name in both.
 *
 * Signed in, the list is the account's plans (sync keeps it current, and
 * clearPersonalData empties it when the account changes). Signed out it sits
 * in sessionStorage and lasts only as long as the tab.
 */

import { planDayDateStr, type ReadingPlanConfig } from '@projectbible/core';
import { localDateStr } from '../stores/clockStore';

export const ACTIVE_PLANS_KEY = 'projectbible_active_reading_plans';
/** The old one-plan key. The Reading Plan screen moves it over to ACTIVE_PLANS_KEY. */
export const LEGACY_ACTIVE_PLAN_KEY = 'projectbible_active_reading_plan';

export interface ActivePlanEntry {
  id: string;
  /** As stored: its dates are strings until the reader turns them back into Dates. */
  plan: any;
}

/**
 * The active plans as stored, oldest first. `from` says where they came from:
 * the plan list, the old one-plan key, or nowhere (nothing stored). Never
 * throws: a corrupt list reads as no plans.
 */
export function readActivePlans(): { plans: ActivePlanEntry[]; from: 'list' | 'legacy' | null } {
  try {
    const stored = localStorage.getItem(ACTIVE_PLANS_KEY) ?? sessionStorage.getItem(ACTIVE_PLANS_KEY);
    if (stored) {
      const plans = JSON.parse(stored);
      return { plans: Array.isArray(plans) ? plans : [], from: 'list' };
    }
    const old = localStorage.getItem(LEGACY_ACTIVE_PLAN_KEY);
    if (old) {
      const data = JSON.parse(old);
      if (data?.id) return { plans: [{ id: data.id, plan: data.plan }], from: 'legacy' };
    }
  } catch {
    // Fall through to no plans.
  }
  return { plans: [], from: null };
}

/**
 * The plan meant by "your plan" where none is chosen: the newest one that has
 * started, so a plan made in December for January doesn't hide the one being
 * read now. The newest of all when none has.
 */
export function currentPlan<T extends ActivePlanEntry>(plans: T[]): T | null {
  const today = localDateStr(new Date());
  const started = plans.filter((entry) => entry.plan.days.some((day: any) => planDayDateStr(day.date) <= today));
  return started.pop() ?? plans[plans.length - 1] ?? null;
}

/** A plan's name: the one it was given, else what kind of plan it is. */
export function planDisplayName(config: Partial<ReadingPlanConfig> | null | undefined): string {
  if (config?.name) return config.name;
  if (config?.ordering === 'harmony') return 'Gospel Harmony';
  if (config?.ordering === 'chronological') return 'Chronological Plan';
  return 'Custom Plan';
}

/** One line in a list of plans to choose from. */
export interface PlanChoice {
  id: string;
  name: string;
}

/** Every active plan that has days to read, oldest first, with its name. */
export function listPlanChoices(): PlanChoice[] {
  return readActivePlans()
    .plans.filter((entry) => entry?.id && Array.isArray(entry.plan?.days) && entry.plan.days.length > 0)
    .map((entry) => ({ id: entry.id, name: planDisplayName(entry.plan.config) }));
}

/**
 * The plan an alarm set to `planId` reads. An alarm saved before plans could
 * be chosen has no id and reads the plan being read now (see currentPlan). Null when
 * the chosen plan is finished or removed, or there is no plan at all.
 */
export function findAlarmPlan(planId: string | undefined): ActivePlanEntry | null {
  const plans = readActivePlans().plans.filter((entry) => entry?.id && Array.isArray(entry.plan?.days));
  if (!planId) return currentPlan(plans);
  return plans.find((entry) => entry.id === planId) ?? null;
}

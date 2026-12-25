/**
 * SyncedReadingAdapter - Reading plan & progress sync
 *
 * Handles pulling reading_plans and reading_progress from Supabase
 * and restoring them to localStorage / IndexedDB.
 *
 * Plans are stored in Supabase as a `config` JSON string; on pull we
 * regenerate the full ReadingPlan object and write it to localStorage
 * so ReadingPlanModal picks it up normally.
 */

import { generateReadingPlan, planDayDateStr } from '@projectbible/core';
import { newerPassage, readingProgressStore, registerProgressSyncHook } from '../stores/ReadingProgressStore';
import type { HarmonySectionProgress, ReadingProgressEntry } from '../stores/ReadingProgressStore';
import { syncQueue } from '../lib/sync/SyncQueueService';
import type { SyncOperation } from '../lib/sync/types';

const STORAGE_ACTIVE_PLAN = 'projectbible_active_reading_plan'; // legacy key
const STORAGE_ACTIVE_PLANS = 'projectbible_active_reading_plans'; // new multi-plan key
const STORAGE_PLAN_HISTORY = 'projectbible_reading_plan_history';
const STORAGE_REMOTE_PLAN_STATUS = 'projectbible_remote_plan_status';

const CAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' → Date at this device's local midnight. */
function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Serialize a full generated plan for the reading_plans.plan_data column.
 * Day dates become timezone-free 'YYYY-MM-DD' strings so every device
 * restores the exact same schedule — no regeneration, no re-shuffling.
 */
export function serializePlanData(plan: any): string {
  const clone = JSON.parse(JSON.stringify(plan)); // Dates → ISO strings
  if (Array.isArray(clone?.days)) {
    for (const d of clone.days) {
      if (d?.date != null) d.date = planDayDateStr(d.date);
    }
  }
  return JSON.stringify(clone);
}

/**
 * A plan's whole reading_plans row, as an upload. Plan ids are
 * "plan_<epoch-ms>", which doubles as the creation time. Pass `archivedAt`
 * for a plan that belongs in history rather than the active list.
 */
export function planUploadOp(id: string, plan: any, archivedAt?: number): SyncOperation {
  const cfg = plan.config;
  const createdMs = parseInt(id.replace('plan_', ''), 10) || Date.now();
  return {
    type: 'INSERT',
    table: 'reading_plans',
    id,
    data: {
      id,
      name: cfg.name || `${plan.totalDays}-day reading plan`,
      config: JSON.stringify({
        ...cfg,
        // Ensure Date objects are serialized as ISO strings
        startDate: cfg.startDate instanceof Date ? cfg.startDate.toISOString() : cfg.startDate,
        endDate:   cfg.endDate   instanceof Date ? cfg.endDate.toISOString()   : cfg.endDate,
      }),
      plan_data: serializePlanData(plan),
      current_day_number: 1,
      status: archivedAt ? 'archived' : 'active',
      ...(archivedAt ? { archived_at: archivedAt } : {}), // BIGINT column — epoch ms
      activated_at: createdMs,                     // BIGINT column — epoch ms
      started_at:   createdMs,                     // BIGINT column — epoch ms
      created_at:   new Date(createdMs).toISOString(), // TIMESTAMPTZ
      updated_at:   new Date().toISOString(),          // TIMESTAMPTZ
    },
  };
}

/**
 * When a plan's days last changed, by catching up. 0 for a plan that has never
 * been changed since it was made by the older app. Read out of the text, so a
 * year of days isn't parsed on every pull just to compare one number.
 */
function revisedAt(planData: unknown): number {
  return typeof planData === 'string' ? Number(planData.match(/"revised":(\d+)/)?.[1] ?? 0) : 0;
}

/** Parse a plan_data payload back into a live plan object for this device. */
function parsePlanData(planData: string): any | null {
  try {
    const plan = JSON.parse(planData);
    if (!plan || !Array.isArray(plan.days) || plan.days.length === 0) return null;
    for (const d of plan.days) {
      if (typeof d.date === 'string' && CAL_DATE_RE.test(d.date)) {
        d.date = parseLocalDate(d.date);
      }
    }
    if (plan.config) {
      if (typeof plan.config.startDate === 'string') plan.config.startDate = new Date(plan.config.startDate);
      if (typeof plan.config.endDate === 'string') plan.config.endDate = new Date(plan.config.endDate);
    }
    return plan;
  } catch {
    return null;
  }
}

/**
 * Last status the server reported per plan id, persisted so the modal's
 * re-upsert can refuse to resurrect a plan archived/deleted on another
 * device even before this session's first pull.
 */
export function getRemotePlanStatuses(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_REMOTE_PLAN_STATUS) ?? '{}');
  } catch {
    return {};
  }
}

function rememberRemotePlanStatuses(rows: any[]): void {
  try {
    const map = getRemotePlanStatuses();
    for (const r of rows ?? []) {
      if (r?.id && r?.status) map[r.id] = r.status;
    }
    localStorage.setItem(STORAGE_REMOTE_PLAN_STATUS, JSON.stringify(map));
  } catch { /* best-effort */ }
}

/**
 * Forget what the server last said about these plans, so a plan brought back
 * from a backup isn't refused re-upload as "archived" or "deleted". The next
 * pull records their status again.
 */
export function forgetRemotePlanStatuses(ids: string[]): void {
  try {
    const map = getRemotePlanStatuses();
    for (const id of ids) delete map[id];
    localStorage.setItem(STORAGE_REMOTE_PLAN_STATUS, JSON.stringify(map));
  } catch { /* best-effort */ }
}

// ─── Reading Plans ────────────────────────────────────────────────────

/**
 * Apply remote reading_plans rows to localStorage.
 * Picks the most recently activated active plan and regenerates it.
 * Called by SyncService on initial pull.
 */
export async function applyRemoteReadingPlans(rows: any[]): Promise<void> {
  if (!rows || rows.length === 0) return;

  rememberRemotePlanStatuses(rows);

  // Separate active from archived/deleted
  const activeRows = rows.filter(r => r.status === 'active');
  const archivedRows = rows.filter(r => r.status === 'archived' || r.status === 'completed');
  // Rows with status === 'deleted' or anything else are skipped entirely

  // Asked for before the plans are read: nothing below waits, so a plan made or
  // caught up while this runs can't be written over with the list from before it.
  const pendingIds = await syncQueue.getPendingIdsFor('reading_plans');

  // ── Active plans: restore ALL active rows ──────────────────────────────────
  const currentPlansRaw = localStorage.getItem(STORAGE_ACTIVE_PLANS);
  let currentPlans: Array<{id: string, plan: any}> = currentPlansRaw ? JSON.parse(currentPlansRaw) : [];

  // Build a set of plan IDs the server considers active
  const remoteActiveIds = new Set(activeRows.map(r => r.id));

  // Remove any local plans the server no longer has as active (deleted/archived
  // remotely) — but never one whose creation is still waiting in the upload
  // queue, or a freshly-made plan would vanish before it ever reached Supabase.
  const before = currentPlans.length;
  currentPlans = currentPlans.filter(e => remoteActiveIds.has(e.id) || pendingIds.has(e.id));
  let changed = currentPlans.length !== before;

  for (const row of activeRows) {
    const existing = currentPlans.find(e => e.id === row.id);
    if (existing) {
      // Plan already exists locally — only apply a name change from the server
      if (row.name && existing.plan?.config?.name !== row.name) {
        existing.plan.config.name = row.name;
        changed = true;
        console.log('[SyncedReading] Updated name for reading plan:', row.id, '->', row.name);
      }
      // Catching up moves a plan's days. The newest arrangement wins: take
      // theirs if it's newer, send ours if a device with older days wrote over it.
      const ours = existing.plan?.maker?.revised ?? 0;
      const theirs = revisedAt(row.plan_data);
      if (theirs > ours) {
        const plan = parsePlanData(row.plan_data);
        if (plan) {
          plan.config.name = existing.plan.config.name;
          existing.plan = plan;
          changed = true;
        }
      } else if (ours > theirs && !pendingIds.has(row.id)) {
        void syncQueue.enqueue(planUploadOp(row.id, existing.plan));
      }
      continue;
    }
    // Not here, with a change still waiting to upload: it was just archived or
    // deleted on this device, and the server hasn't heard yet.
    if (pendingIds.has(row.id)) continue;
    // Plan is new locally — restore it from the server. Prefer the exact
    // day-by-day schedule (plan_data); regenerating from config re-rolls any
    // shuffle/randomization and lands checkmarks on different chapters.
    try {
      let plan = row.plan_data ? parsePlanData(row.plan_data) : null;
      if (!plan) {
        const config = typeof row.config === 'string' ? JSON.parse(row.config) : row.config;
        if (config.startDate && typeof config.startDate === 'string') config.startDate = new Date(config.startDate);
        if (config.endDate && typeof config.endDate === 'string') config.endDate = new Date(config.endDate);
        plan = generateReadingPlan(config);
        // Freeze this device's arrangement as the canonical one so every other
        // device restores the identical schedule from now on.
        void syncQueue.enqueue({
          type: 'INSERT',
          table: 'reading_plans',
          id: row.id,
          data: { id: row.id, plan_data: serializePlanData(plan), updated_at: new Date().toISOString() },
        });
      }
      if (row.name) plan.config.name = row.name;
      currentPlans.push({ id: row.id, plan });
      changed = true;
      console.log('[SyncedReading] Restored active reading plan:', row.id, row.plan_data ? '(exact schedule)' : '(regenerated + frozen)');
    } catch (err) {
      console.error('[SyncedReading] Failed to restore reading plan:', row.id, err);
    }
  }

  // Also check legacy single-plan key and migrate if needed
  if (!currentPlansRaw) {
    const existingOld = localStorage.getItem(STORAGE_ACTIVE_PLAN);
    if (existingOld) {
      try {
        const existingData = JSON.parse(existingOld);
        if (!currentPlans.some(e => e.id === existingData.id)) {
          currentPlans.push({ id: existingData.id, plan: existingData.plan });
          changed = true;
        }
      } catch { /* ignore */ }
    }
  }

  if (changed || currentPlans.length > 0) {
    localStorage.setItem(STORAGE_ACTIVE_PLANS, JSON.stringify(currentPlans));
    localStorage.removeItem(STORAGE_ACTIVE_PLAN);
  }

  // ── History: merge archived rows ───────────────────────────────────────────
  try {
    const history: any[] = [];
    for (const r of archivedRows) {
      try {
        let plan = r.plan_data ? parsePlanData(r.plan_data) : null;
        if (!plan) {
          const cfg = typeof r.config === 'string' ? JSON.parse(r.config) : r.config;
          if (cfg.startDate && typeof cfg.startDate === 'string') cfg.startDate = new Date(cfg.startDate);
          if (cfg.endDate && typeof cfg.endDate === 'string') cfg.endDate = new Date(cfg.endDate);
          plan = generateReadingPlan(cfg);
        }
        if (r.name) plan.config.name = r.name;
        history.push({
          id: r.id,
          plan,
          createdAt: r.activated_at ? new Date(r.activated_at).toISOString() : new Date().toISOString(),
          completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : (r.archived_at ? new Date(r.archived_at).toISOString() : null),
        });
      } catch { /* skip rows with invalid config */ }
    }

    if (history.length > 0) {
      const existingHistory = localStorage.getItem(STORAGE_PLAN_HISTORY);
      const merged: any[] = existingHistory ? JSON.parse(existingHistory) : [];
      const ids = new Set(history.map((h: any) => h.id));
      const kept = merged.filter((h: any) => !ids.has(h.id));
      localStorage.setItem(STORAGE_PLAN_HISTORY, JSON.stringify([...kept, ...history]));
    }
  } catch { /* history update is best-effort */ }

  // ── History: prune stale in-progress shadow entries ────────────────────────
  // Plan creation also writes a completedAt:null entry into history. If the
  // plan was since deleted on another device the server row is gone, but this
  // device's shadow entry survives — and the archive tab's abandoned-plan
  // recovery would resurrect the plan from it. Drop in-progress entries the
  // server no longer knows, unless a queued local op still owns the id.
  try {
    const remoteIds = new Set(rows.filter(r => r.status !== 'deleted').map(r => r.id));
    const historyRaw = localStorage.getItem(STORAGE_PLAN_HISTORY);
    if (historyRaw) {
      const entries: any[] = JSON.parse(historyRaw);
      const pruned = entries.filter(
        (h: any) => h.completedAt !== null || remoteIds.has(h.id) || pendingIds.has(h.id)
      );
      if (pruned.length !== entries.length) {
        localStorage.setItem(STORAGE_PLAN_HISTORY, JSON.stringify(pruned));
        console.log('[SyncedReading] Pruned', entries.length - pruned.length, 'stale in-progress plan history entries');
      }
    }
  } catch { /* history pruning is best-effort */ }
}

// ─── Reading Progress ─────────────────────────────────────────────────

/**
 * Map a ReadingProgressEntry to Supabase reading_progress columns and enqueue.
 * Single push path for ALL progress writes — reader flow and plan modal alike —
 * wired to the store via registerProgressSyncHook below.
 */
export function queueProgressEntry(entry: ReadingProgressEntry): Promise<void> {
  console.log(`[SyncedReading] → PUSH day=${entry.dayNumber} completed=${entry.completed} chaptersRead=${entry.chaptersRead.length} id=${entry.id}`);
  // All timestamp columns (created_at, completed_at, started_reading_at, updated_at)
  // are TIMESTAMPTZ in Supabase — must send ISO 8601 strings, NOT raw epoch-ms.
  const msToIso = (ms: number | undefined | null): string | null =>
    ms != null && ms > 0 ? new Date(ms).toISOString() : null;
  return syncQueue.enqueue({
    type: 'INSERT',
    table: 'reading_progress',
    id: entry.id,
    data: {
      id: entry.id,
      plan_id: entry.planId,
      day_number: entry.dayNumber,
      completed: entry.completed ? 1 : 0,
      created_at: msToIso(entry.createdAt) ?? new Date().toISOString(),
      completed_at: msToIso(entry.completedAt),
      started_reading_at: msToIso(entry.startedReadingAt),
      chapters_read: JSON.stringify(entry.chaptersRead),
      catch_up_adjustment: entry.catchUpAdjustment
        ? JSON.stringify(entry.catchUpAdjustment)
        : null,
      harmony_sections: entry.harmonySections
        ? JSON.stringify(entry.harmonySections)
        : null,
      updated_at: new Date().toISOString(),
    },
  });
}

/** Set of "book::chapter::timestamp::type" keys for every action in a remote row. */
function remoteActionKeys(row: any): Set<string> {
  const keys = new Set<string>();
  try {
    const chapters = typeof row.chapters_read === 'string'
      ? JSON.parse(row.chapters_read)
      : (row.chapters_read ?? []);
    for (const ch of chapters) {
      for (const a of ch?.actions ?? []) {
        keys.add(`${ch.book}::${ch.chapter}::${a.timestamp}::${a.type}`);
      }
    }
  } catch { /* treat unparseable as empty */ }
  return keys;
}

/** Does this local entry hold progress the server doesn't have yet? */
function needsPush(local: ReadingProgressEntry, remote: any | undefined): boolean {
  if (!remote) {
    // Only push rows that carry real progress — skip empty placeholder days.
    const hasActions = (local.chaptersRead ?? []).some(ch => (ch.actions ?? []).length > 0);
    return local.completed || hasActions || (local.harmonySections?.length ?? 0) > 0;
  }
  const remoteCompleted = remote.completed === true || remote.completed === 1;
  if (local.completed && !remoteCompleted) return true;
  const keys = remoteActionKeys(remote);
  for (const ch of local.chaptersRead ?? []) {
    for (const a of ch.actions ?? []) {
      if (!keys.has(`${ch.book}::${ch.chapter}::${a.timestamp}::${a.type}`)) return true;
    }
  }
  if (!local.harmonySections?.length) return false;
  if (!remote.harmony_sections) return true;
  // The cloud keeps the last row it was sent, so a tick made while another
  // device was writing can be missing from it.
  try {
    const sections: HarmonySectionProgress[] = typeof remote.harmony_sections === 'string'
      ? JSON.parse(remote.harmony_sections)
      : remote.harmony_sections;
    return local.harmonySections.some((mine) => {
      const theirs = sections.find((s) => String(s.sectionId) === String(mine.sectionId));
      return mine.passages.some((passage) => {
        const other = theirs?.passages.find((p) => p.label === passage.label);
        return other ? newerPassage(passage, other) : passage.completed;
      });
    });
  } catch {
    return true;
  }
}

/**
 * Push local progress the server is missing. This is the recovery path for
 * progress that was marked while pushes weren't happening (e.g. reader-flow
 * marks before the sync hook existed) — safe to over-push because the
 * upsert_reading_progress RPC union-merges server-side.
 */
async function reconcileLocalProgress(remoteRows: any[]): Promise<void> {
  try {
    const remoteById = new Map<string, any>();
    for (const r of remoteRows ?? []) remoteById.set(r.id, r);

    const planIds = new Set<string>();
    for (const storageKey of [STORAGE_ACTIVE_PLANS, STORAGE_PLAN_HISTORY]) {
      try {
        const entries = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
        for (const e of entries) if (e?.id) planIds.add(e.id);
      } catch { /* ignore corrupt storage */ }
    }

    let pushed = 0;
    for (const planId of planIds) {
      const locals = await readingProgressStore.getProgressForPlan(planId);
      for (const local of locals) {
        if (needsPush(local, remoteById.get(local.id))) {
          void queueProgressEntry(local);
          pushed++;
        }
      }
    }
    if (pushed > 0) {
      console.log(`[SyncedReading] Reconcile: queued ${pushed} local progress entries the server was missing`);
    }
  } catch (err) {
    console.error('[SyncedReading] Reconcile error:', err);
  }
}

/**
 * Apply remote reading_progress rows to IndexedDB.
 * Called by SyncService on full pulls (fullPull=true, triggers reconciliation)
 * and by the Realtime handler for single rows (fullPull=false).
 */
export async function applyRemoteReadingProgress(
  rows: any[],
  opts: { fullPull?: boolean } = {},
): Promise<void> {
  if (!rows || rows.length === 0) {
    if (opts.fullPull) await reconcileLocalProgress([]);
    return;
  }

  // Log a compact summary so we can see which plans/days/completion came in
  const incomingSummary = rows.map(r => `day${r.day_number}(done=${r.completed})`).join(', ');
  console.log(`[SyncedReading] ← PULL ${rows.length} rows | plan=${rows[0]?.plan_id} | ${incomingSummary}`);

  // Build all entries first, then batch-upsert in one call to avoid race conditions
  const entries: any[] = [];
  for (const row of rows) {
    try {
      const chaptersRead = typeof row.chapters_read === 'string'
        ? JSON.parse(row.chapters_read)
        : (row.chapters_read ?? []);

      const catchUpAdjustment = row.catch_up_adjustment
        ? (typeof row.catch_up_adjustment === 'string'
            ? JSON.parse(row.catch_up_adjustment)
            : row.catch_up_adjustment)
        : undefined;

      // created_at / completed_at / started_reading_at may be ISO strings
      // (TIMESTAMPTZ) or epoch-ms numbers — normalize to epoch-ms for IndexedDB.
      const toMs = (v: any): number | undefined =>
        v == null ? undefined : typeof v === 'number' ? v : new Date(v).getTime();

      const harmonySections = row.harmony_sections
        ? (typeof row.harmony_sections === 'string'
            ? JSON.parse(row.harmony_sections)
            : row.harmony_sections)
        : undefined;

      entries.push({
        id: row.id,
        planId: row.plan_id,
        dayNumber: row.day_number,
        completed: row.completed === 1 || row.completed === true,
        createdAt: toMs(row.created_at) ?? 0,
        completedAt: toMs(row.completed_at),
        startedReadingAt: toMs(row.started_reading_at),
        chaptersRead,
        catchUpAdjustment,
        harmonySections,
      });
    } catch (err) {
      console.error('[SyncedReading] Failed to parse progress row:', row.id, err);
    }
  }

  if (entries.length > 0) {
    await readingProgressStore.upsertEntries(entries);
  }

  console.log(`[SyncedReading] Applied ${entries.length} reading_progress rows`);
  bumpReadingProgressVersion();

  // On full pulls, push back anything local the server doesn't know about.
  if (opts.fullPull) {
    await reconcileLocalProgress(rows);
  }
}

// ─── Realtime handler for reading_progress ───────────────────────────
//
// When another device writes a progress row, Supabase fires a Realtime
// INSERT/UPDATE event. We apply it directly to IndexedDB so the modal
// updates without requiring a manual refresh or second tab-switch.

async function handleRealtimeProgressChange(change: any): Promise<void> {
  if (change.eventType === 'DELETE') return; // nothing to apply
  const row = change.new;
  if (!row?.id) return;
  console.log(`[SyncedReading] ← REALTIME ${change.eventType} | plan=${row.plan_id} day=${row.day_number} completed=${row.completed} id=${row.id}`);
  try {
    await applyRemoteReadingProgress([row]);
    // bumpReadingProgressVersion is already called inside applyRemoteReadingProgress
  } catch (err) {
    console.error('[SyncedReading] Realtime progress apply error:', err);
  }
}

// ─── Self-register with SyncService ──────────────────────────────────

import { syncService } from '../lib/sync/SyncService';
import { realtimeService } from '../lib/sync/RealtimeService';
import { bumpReadingProgressVersion } from '../stores/readingProgressVersionStore';
// The bump is here rather than inside applyRemoteReadingPlans because that
// function returns early on an empty pull, and an empty pull is exactly the
// case the watchers need to hear about: a device that just signed in has no
// plan on screen and is waiting to be told whether one is coming. Progress
// has announced itself since it was written; the plan list never did, so
// signing in restored the plan to localStorage and left the profile screen
// still saying there was no reading today until it was reopened.
syncService.registerApplyFn('reading_plans', async (rows) => {
  await applyRemoteReadingPlans(rows);
  bumpReadingProgressVersion();
});
syncService.registerApplyFn('reading_progress', (rows) =>
  applyRemoteReadingProgress(rows, { fullPull: true }));
realtimeService.onTableChange('reading_progress', handleRealtimeProgressChange);

// Every local progress mutation (reader flow, plan modal, catch-up) pushes
// through the queue automatically — no manual "Sync Now" needed.
registerProgressSyncHook((entry) => {
  void queueProgressEntry(entry);
  bumpReadingProgressVersion();
});

import { openDB, readTransaction, withOwner } from "../adapters/db";
import { normalizeBookName } from "../lib/bibleData";

export type ChapterActionType = "checked" | "unchecked";

// ---------------------------------------------------------------------------
// Harmony progress types
// ---------------------------------------------------------------------------

export interface HarmonyPassageProgress {
  label: string;
  book: string;
  startChapter: number;
  startVerse: number;
  endChapter: number;
  endVerse: number | null;
  completed: boolean;
  completedAt?: number;
  /** When it was last ticked or unticked, so the newest change wins between devices. */
  changedAt?: number;
}

export interface HarmonySectionProgress {
  sectionId: number | string;
  title: string;
  passages: HarmonyPassageProgress[];
  completed: boolean;
  completedAt?: number;
}

export interface ChapterAction {
  type: ChapterActionType;
  timestamp: number;
}

export interface ChapterProgress {
  book: string;
  chapter: number;
  actions: ChapterAction[];
}

export interface CatchUpAdjustment {
  originalDayNumber: number;
  addedChapters: Array<{ book: string; chapter: number }>;
}

export interface ReadingProgressEntry {
  id: string; // "planId-dayNumber"
  planId: string;
  dayNumber: number;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
  startedReadingAt?: number;
  chaptersRead: ChapterProgress[];
  catchUpAdjustment?: CatchUpAdjustment;
  /** Harmony plans: verse-range + section level progress */
  harmonySections?: HarmonySectionProgress[];
  /**
   * The account this row belongs to. Carried through serialize/deserialize
   * rather than left to the stamping wrapper in db.ts, because serialize
   * rebuilds the record field by field and would otherwise drop an existing
   * owner on every rewrite. See PERSONAL_STORES.
   */
  ownerId?: string;
}

/**
 * Hook invoked after every local progress mutation so the sync layer can
 * push the updated entry to Supabase. Registered by SyncedReadingAdapter.
 * Intentionally NOT fired by upsertEntries (the remote-apply path) so
 * pulled data is never echoed straight back to the server.
 */
export type ProgressSyncHook = (entry: ReadingProgressEntry) => void;
let progressSyncHook: ProgressSyncHook | null = null;
export function registerProgressSyncHook(fn: ProgressSyncHook): void {
  progressSyncHook = fn;
}
function notifySync(entry: ReadingProgressEntry): void {
  try {
    progressSyncHook?.(entry);
  } catch (err) {
    console.error('[ReadingProgress] sync hook error:', err);
  }
}

function buildEntryId(planId: string, dayNumber: number): string {
  return `${planId}-${dayNumber}`;
}

/**
 * Progress is keyed by book and chapter, so the book name has to be normalized
 * first. Plan data is generated with plural forms — `reading-plan.ts` writes
 * "Psalms" — while the reader canonicalizes to "Psalm". Comparing them raw
 * meant `Psalm::5` never matched `Psalms::5`, so ticking a chapter off added a
 * second, orphaned row instead of updating the plan's own. Completion requires
 * every row to be checked, and the orphan never could be, so a Psalms day could
 * never be finished.
 */
export function getChapterKey(book: string, chapter: number): string {
  return `${normalizeBookName(book)}::${chapter}`;
}

function isChapterChecked(chapterProgress: ChapterProgress | undefined): boolean {
  if (!chapterProgress || chapterProgress.actions.length === 0) return false;
  const latest = chapterProgress.actions[chapterProgress.actions.length - 1];
  return latest.type === "checked";
}

/**
 * Union-merge chaptersRead from two entries.
 * All unique chapter actions from both sides are preserved; actions are
 * deduplicated by (timestamp, type) and sorted chronologically.
 */
function mergeChaptersRead(a: ChapterProgress[], b: ChapterProgress[]): ChapterProgress[] {
  const merged = new Map<string, ChapterProgress>();
  for (const ch of a) {
    merged.set(getChapterKey(ch.book, ch.chapter), { ...ch, actions: [...ch.actions] });
  }
  for (const ch of b) {
    const key = getChapterKey(ch.book, ch.chapter);
    if (merged.has(key)) {
      const existing = merged.get(key)!;
      const combined = [...existing.actions, ...ch.actions];
      const seen = new Set<string>();
      const deduped = combined.filter((a) => {
        const k = `${a.timestamp}:${a.type}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      deduped.sort((x, y) => x.timestamp - y.timestamp);
      existing.actions = deduped;
    } else {
      merged.set(key, { ...ch, actions: [...ch.actions] });
    }
  }
  return Array.from(merged.values());
}

/**
 * Union-merge harmonySections from two entries.
 *
 * A passage ticked on either device stays ticked, unless it was unticked after
 * that. An untick only counts when it says when (`changedAt`): rows saved
 * before that was kept can't tell "unticked" from "not read yet".
 */
function mergeHarmonySections(a: HarmonySectionProgress[], b: HarmonySectionProgress[]): HarmonySectionProgress[] {
  const merged: HarmonySectionProgress[] = a.map(s => ({
    ...s,
    passages: s.passages.map(p => ({ ...p })),
  }));
  for (const inSec of b) {
    const exSec = merged.find(s => s.sectionId === inSec.sectionId);
    if (exSec) {
      for (const inPass of inSec.passages) {
        const exPass = exSec.passages.find(p => p.label === inPass.label);
        if (exPass) {
          if (newerPassage(inPass, exPass)) {
            exPass.completed = inPass.completed;
            exPass.completedAt = inPass.completedAt;
            exPass.changedAt = inPass.changedAt;
          }
        } else {
          exSec.passages.push({ ...inPass });
        }
      }
      closeSection(exSec, inSec.completedAt ?? exSec.completedAt ?? Date.now());
    } else {
      merged.push({ ...inSec, passages: inSec.passages.map(p => ({ ...p })) });
    }
  }
  return merged;
}

/** Whether `a`'s tick, or untick, should replace `b`'s. */
export function newerPassage(a: HarmonyPassageProgress, b: HarmonyPassageProgress): boolean {
  if (a.completed === b.completed) return (a.changedAt ?? 0) > (b.changedAt ?? 0);
  const at = (p: HarmonyPassageProgress) => p.changedAt ?? p.completedAt ?? 0;
  if (a.completed) return !b.changedAt || at(a) >= b.changedAt;
  return !!a.changedAt && a.changedAt > at(b);
}

/** A section is done when all of its passages are. */
function closeSection(section: HarmonySectionProgress, at: number): void {
  section.completed = section.passages.length > 0 && section.passages.every((p) => p.completed);
  section.completedAt = section.completed ? (section.completedAt ?? at) : undefined;
}

/** What a day holds: whole chapters, or passages in sections. */
export type DayItems =
  | { chapters: Array<{ book: string; chapter: number }> }
  | { sections: HarmonySectionProgress[] };

/** One tick, or untick, and when it happened. */
export type TickChange = { done: boolean; at: number } & (
  | { book: string; chapter: number }
  | { section: number | string; label: string }
);

/** Makes a row list what its day holds now. Nothing ever ticked is dropped. */
function matchDay(entry: ReadingProgressEntry, items: DayItems): void {
  if ('chapters' in items) {
    const wanted = new Map(items.chapters.map((ch) => [getChapterKey(ch.book, ch.chapter), ch]));
    const kept = new Map<string, ChapterProgress>();
    for (const ch of entry.chaptersRead) {
      const key = getChapterKey(ch.book, ch.chapter);
      const seen = kept.get(key);
      if (seen) seen.actions = [...seen.actions, ...ch.actions].sort((a, b) => a.timestamp - b.timestamp);
      else if (wanted.has(key) || ch.actions.length) {
        kept.set(key, { book: normalizeBookName(ch.book), chapter: ch.chapter, actions: [...ch.actions] });
      }
    }
    for (const [key, { book, chapter }] of wanted) {
      if (!kept.has(key)) kept.set(key, { book: normalizeBookName(book), chapter, actions: [] });
    }
    entry.chaptersRead = [...kept.values()];
    return;
  }
  const had = entry.harmonySections ?? [];
  const same = (a: HarmonySectionProgress, b: HarmonySectionProgress) => String(a.sectionId) === String(b.sectionId);
  const touched = (p: HarmonyPassageProgress) => p.completed || !!p.changedAt;
  const out = items.sections.map((section) => {
    const old = had.find((item) => same(item, section));
    const passages = section.passages.map((p) => old?.passages.find((q) => q.label === p.label) ?? { ...p });
    const gone = (old?.passages ?? []).filter((q) => touched(q) && !passages.includes(q));
    return { ...section, sectionId: old?.sectionId ?? section.sectionId, passages: [...passages, ...gone] };
  });
  for (const old of had) {
    if (out.some((section) => same(section, old))) continue;
    const passages = old.passages.filter(touched);
    if (passages.length) out.push({ ...old, passages });
  }
  entry.harmonySections = out;
}

function applyChange(entry: ReadingProgressEntry, change: TickChange): void {
  const { done, at } = change;
  if ('label' in change) {
    const passage = entry.harmonySections
      ?.find((section) => String(section.sectionId) === String(change.section))
      ?.passages.find((p) => p.label === change.label);
    if (!passage || passage.completed === done) return;
    passage.completed = done;
    passage.completedAt = done ? at : undefined;
    passage.changedAt = at;
    return;
  }
  const key = getChapterKey(change.book, change.chapter);
  let chapter = entry.chaptersRead.find((ch) => getChapterKey(ch.book, ch.chapter) === key);
  if (!chapter) {
    chapter = { book: normalizeBookName(change.book), chapter: change.chapter, actions: [] };
    entry.chaptersRead.push(chapter);
  }
  if (isChapterChecked(chapter) === done) return;
  // Always the newest entry in its log, which is the one that counts.
  const last = Math.max(0, ...chapter.actions.map((action) => action.timestamp));
  chapter.actions.push({ type: done ? 'checked' : 'unchecked', timestamp: Math.max(at, last + 1) });
}

function recomputeCompletion(entry: ReadingProgressEntry): ReadingProgressEntry {
  // Harmony plans: complete when all passages in all sections are done
  if (entry.harmonySections && entry.harmonySections.length > 0) {
    const allDone = entry.harmonySections.every(sec => sec.completed);
    if (allDone) {
      if (!entry.completed) {
        entry.completed = true;
        entry.completedAt = Date.now();
      }
    } else {
      entry.completed = false;
      entry.completedAt = undefined;
    }
    return entry;
  }

  // Standard plans: complete when all chapters checked
  const allChecked = entry.chaptersRead.every((chapterProgress) =>
    isChapterChecked(chapterProgress),
  );

  if (allChecked && entry.chaptersRead.length > 0) {
    if (!entry.completed) {
      entry.completed = true;
      entry.completedAt = Date.now();
    }
  } else {
    entry.completed = false;
    entry.completedAt = undefined;
  }

  return entry;
}

export class ReadingProgressStore {
  async getDayProgress(planId: string, dayNumber: number): Promise<ReadingProgressEntry | undefined> {
    const id = buildEntryId(planId, dayNumber);
    const record = await readTransaction("reading_progress", (store) => store.get(id));
    if (!record) return undefined;
    return this.deserialize(record);
  }

  async getProgressForPlan(planId: string): Promise<ReadingProgressEntry[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("reading_progress", "readonly");
      const store = tx.objectStore("reading_progress");
      const index = store.index("planId");
      const request = index.getAll(planId);

      request.onsuccess = () => {
        const results = (request.result || []).map((record) => this.deserialize(record));
        resolve(results);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async upsertEntries(entries: ReadingProgressEntry[]): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("reading_progress", "readwrite");
      const store = tx.objectStore("reading_progress");
      let pending = entries.length;
      if (pending === 0) { resolve(); return; }

      entries.forEach((incoming) => {
        const key = incoming.id;
        const getReq = store.get(key);
        getReq.onsuccess = () => {
          const existing: ReadingProgressEntry | undefined = getReq.result
            ? this.deserialize(getReq.result)
            : undefined;
          // Conflict resolution: union-merge both entries so no progress from
          // any device is ever discarded.
          let winner = incoming;
          if (existing) {
            const mergedChapters = mergeChaptersRead(
              existing.chaptersRead ?? [],
              incoming.chaptersRead ?? [],
            );
            const mergedSections =
              existing.harmonySections || incoming.harmonySections
                ? mergeHarmonySections(
                    existing.harmonySections ?? [],
                    incoming.harmonySections ?? [],
                  )
                : undefined;
            // completed is true if either device marked it complete
            const completed = existing.completed || incoming.completed;
            // completedAt: most recent non-null value
            const completedAt =
              existing.completedAt && incoming.completedAt
                ? Math.max(existing.completedAt, incoming.completedAt)
                : existing.completedAt ?? incoming.completedAt;
            // startedReadingAt: earliest non-null value
            const startedReadingAt =
              existing.startedReadingAt && incoming.startedReadingAt
                ? Math.min(existing.startedReadingAt, incoming.startedReadingAt)
                : existing.startedReadingAt ?? incoming.startedReadingAt;
            // createdAt: earliest
            const createdAt = Math.min(
              existing.createdAt ?? Infinity,
              incoming.createdAt ?? Infinity,
            );
            winner = {
              ...incoming,
              // The row on the device already names an account; a pulled row
              // does not, so the existing stamp is the one that survives.
              ownerId: existing.ownerId ?? incoming.ownerId,
              chaptersRead: mergedChapters,
              harmonySections: mergedSections,
              completed,
              completedAt,
              startedReadingAt,
              createdAt,
            };
            // Re-derive completed flag from merged chapter state
            winner = recomputeCompletion(winner);
          }
          // Own transaction, so the stamping wrapper in db.ts is not in play —
          // stamp by hand. The merged winner keeps the existing row's owner
          // where there was one.
          store.put(withOwner(this.serialize(winner)));
          pending--;
          if (pending === 0) resolve();
        };
        getReq.onerror = () => {
          // On read error, just write the incoming entry
          store.put(withOwner(this.serialize(incoming)));
          pending--;
          if (pending === 0) resolve();
        };
      });

      tx.onerror = () => reject(tx.error);
    });
  }

  /**
   * Tick and untick within one day, and keep its row listing what the day holds
   * now. The one way progress is written. A day with no row yet gets one.
   *
   * Reads and writes in one transaction, so two quick taps can't lose a tick.
   */
  async applyTicks(planId: string, dayNumber: number, items: DayItems, changes: TickChange[]): Promise<void> {
    const db = await openDB();
    const saved = await new Promise<ReadingProgressEntry | null>((resolve, reject) => {
      const tx = db.transaction("reading_progress", "readwrite");
      const store = tx.objectStore("reading_progress");
      const id = buildEntryId(planId, dayNumber);
      let out: ReadingProgressEntry | null = null;
      const request = store.get(id);
      request.onsuccess = () => {
        const entry: ReadingProgressEntry = request.result
          ? this.deserialize(request.result)
          : { id, planId, dayNumber, completed: false, createdAt: Date.now(), chaptersRead: [] };
        const before = JSON.stringify(entry);
        matchDay(entry, items);
        for (const change of changes) applyChange(entry, change);
        const latest = Math.max(0, ...changes.map((change) => change.at)) || Date.now();
        for (const section of entry.harmonySections ?? []) closeSection(section, latest);
        const wasDone = entry.completed;
        recomputeCompletion(entry);
        if (entry.completed && !wasDone) entry.completedAt = latest;
        if (request.result && JSON.stringify(entry) === before) return;
        out = entry;
        // Own transaction, so the row's owner is stamped by hand (see upsertEntries).
        store.put(withOwner(this.serialize(entry)));
      };
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("reading_progress transaction aborted"));
    });
    if (saved) notifySync(saved);
  }

  private serialize(entry: ReadingProgressEntry) {
    return {
      id: entry.id,
      planId: entry.planId,
      dayNumber: entry.dayNumber,
      completed: entry.completed ? 1 : 0,
      createdAt: entry.createdAt,
      completedAt: entry.completedAt,
      startedReadingAt: entry.startedReadingAt,
      chaptersRead: JSON.stringify(entry.chaptersRead),
      catchUpAdjustment: entry.catchUpAdjustment ? JSON.stringify(entry.catchUpAdjustment) : undefined,
      harmonySections: entry.harmonySections ? JSON.stringify(entry.harmonySections) : undefined,
      ownerId: entry.ownerId,
    };
  }

  private deserialize(record: any): ReadingProgressEntry {
    return {
      id: record.id,
      planId: record.planId,
      dayNumber: record.dayNumber,
      completed: Boolean(record.completed),
      createdAt: record.createdAt,
      completedAt: record.completedAt ?? undefined,
      startedReadingAt: record.startedReadingAt ?? undefined,
      chaptersRead: record.chaptersRead ? JSON.parse(record.chaptersRead) : [],
      catchUpAdjustment: record.catchUpAdjustment
        ? JSON.parse(record.catchUpAdjustment)
        : undefined,
      harmonySections: record.harmonySections
        ? JSON.parse(record.harmonySections)
        : undefined,
      ownerId: record.ownerId ?? undefined,
    };
  }
}

export const readingProgressStore = new ReadingProgressStore();

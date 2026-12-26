/**
 * annotationWindow.ts
 *
 * The small window a commentary pill or a ◆ in the text opens: that verse's
 * commentary and cross-references, and nothing else. It is a docked window like
 * any other, so it resizes, moves to another edge and closes the same way, but
 * the marks in the text are the only way in. It is left out of windowTypes.ts
 * on purpose.
 *
 * There is only ever one. Tapping another mark switches the open window to that
 * verse, where it is and at the size it is.
 */

import { get } from 'svelte/store';
import { windowStore } from './stores/windowStore';
import { dockEdge, DOCK_SIZE } from './dockEdge';
import { showWindowLimitNotice } from './windowTypes';
import { MAIN_READER } from '../stores/navigationStore';

export type AnnotationTab = 'references' | 'commentary';

/** What the window shows. Saved with the window, so a relaunch brings it back. */
export interface AnnotationView {
  /** Bumped by every open, so the pane can tell one from its own writes below. */
  seq: number;
  /** The reader the mark is in: `main`, or a window's id. Links go back to it. */
  readerId: string;
  book: string;
  chapter: number;
  verse: number;
  /** The tab the tapped mark stands for. With `author`, it says which mark glows. */
  tab: AnnotationTab;
  /** The commentator whose pill was tapped; '' for the ◆. */
  author: string;
  /** The commentators switched on in that reader. Only theirs is shown. */
  authors: string[];
  /** The tab showing now, which the reader may have switched. */
  shownTab: AnnotationTab;
  /** How far down it is read; null opens on `author`'s part, or the top. */
  scrollTop: number | null;
}

/** The part of the view a crumb saves, so walking back to it brings the window back. */
export interface AnnotationOrigin {
  surface: 'annotation';
  book: string;
  chapter: number;
  verse: number;
  tab: AnnotationTab;
  /** Missing on crumbs saved before it was kept. */
  shownTab?: AnnotationTab;
  author: string;
  /** Missing on crumbs saved before it was kept. */
  scrollTop?: number;
}

/**
 * Show this verse in the window, opening it if it isn't up. Returns false at
 * the six-window cap, after saying so.
 */
export function openAnnotationWindow(view: Omit<AnnotationView, 'seq'>): boolean {
  const state: AnnotationView = { ...view, seq: Date.now() };

  const existing = get(windowStore).find((w) => w.contentType === 'annotation');
  if (existing) {
    windowStore.updateContentState(existing.id, state);
    return true;
  }

  const id = windowStore.createWindow(dockEdge(), DOCK_SIZE);
  if (!id) {
    showWindowLimitNotice();
    return false;
  }
  windowStore.setWindowContent(id, 'annotation', state);
  return true;
}

/** What a reader lends the window: the translation it is in, and how a link moves it. */
export interface AnnotationReader {
  translation: () => string;
  follow: (to: { book: string; chapter: number; verse: number }, from: AnnotationOrigin) => void;
}

const readers = new Map<string, AnnotationReader>();

/** Called by a reader as it mounts; returns the call to make as it unmounts. */
export function registerAnnotationReader(id: string, reader: AnnotationReader): () => void {
  readers.set(id, reader);
  return () => {
    if (readers.get(id) === reader) readers.delete(id);
  };
}

/** The reader the mark was in, or the main one if that has been closed. */
export function annotationReader(id: string): AnnotationReader | undefined {
  return readers.get(id) ?? readers.get(MAIN_READER);
}

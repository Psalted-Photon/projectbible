import { windowStore, type WindowContentType } from './stores/windowStore';
import { isbeModalStore } from '../stores/isbeModalStore';
import { navesModalStore } from '../stores/navesModalStore';
import { personModalStore } from '../stores/personModalStore';
import { lexicalModalStore } from '../stores/lexicalModalStore';
import { strongsModalStore } from '../stores/strongsModalStore';
import { lookupStore } from '../stores/lookupStore';
import { lookupReader, MAIN_READER } from '../stores/navigationStore';
import { EMPTY_WORKS, type WorksResolution } from '../adapters/lexicon-lookup';
import type { DBMorphology } from '../adapters/db';
import type { EntryTab, EntryView } from './strongs/entry';
import type { NameTarget } from './strongs/kjvNames';

/**
 * Switching between the five reference works.
 *
 * This is one path on purpose. The work tabs used to call the old "jump to the
 * encyclopedia" buttons, which were built to *replace* the card you were on and
 * only ever knew how to open a centered card — so inside a docked window they
 * threw a card over the whole app instead of changing the window. Tabs and
 * jump-links wanting different things from the same code is what caused that,
 * so the jump-links are gone and everything comes through here.
 */
export type WorkKey = 'dictionary' | 'topical' | 'encyclopedia' | 'people' | 'strongs';

/** Which docked-window content each work renders as. */
const WINDOW_TYPE: Record<WorkKey, WindowContentType> = {
  dictionary: 'wordstudy',
  topical: 'naves',
  encyclopedia: 'isbe',
  people: 'person',
  strongs: 'strongs',
};

/**
 * Can this work be shown inside a docked window?
 *
 * All five can, now that the dictionary's contents are separable from its card.
 * Kept as a function because a tab that can't do something should gray out
 * rather than quietly opening a card over the top, and this is where that would
 * be said.
 */
export function worksInWindow(_work: WorkKey): boolean {
  return true;
}

/**
 * Every field any of the five works keeps in a window, blanked.
 *
 * A window's saved details are *merged* rather than replaced, so switching from
 * an article to a topic would otherwise leave the article's id, its open
 * section and its back-trail behind — and the topic would try to restore a
 * section it doesn't have and walk a trail of the wrong shape. Anything not
 * owned by the incoming work has to be cleared on the way in.
 */
const BLANK = {
  kind: null,
  entryId: null,
  placeId: null,
  topicId: null,
  personId: null,
  strongsId: null,
  strongsSearch: null,
  selectedText: '',
  primaryName: '',
  tab: null,
  expanded: {},
  expandedBooks: [],
  visited: [],
  scrollTop: 0,
  scrollFor: null,
  trail: [],
};

/** The window state for a work, given a resolved subject. Null when that work
 *  has nothing for this subject. */
function subjectState(work: WorkKey, works: WorksResolution | null): Record<string, unknown> | null {
  if (!works) return null;
  switch (work) {
    case 'encyclopedia': {
      const entry = works.entry;
      if (!entry) return null;
      return {
        ...BLANK,
        kind: entry.kind,
        entryId: entry.entryId,
        placeId: entry.placeId ?? null,
        primaryName: entry.primaryName,
      };
    }
    case 'topical': {
      const topic = works.topic;
      if (!topic) return null;
      return { ...BLANK, topicId: topic.id, primaryName: topic.name };
    }
    case 'people': {
      const found = works.person;
      if (!found) return null;
      return {
        ...BLANK,
        personId: found.person.id,
        primaryName: found.person.displayTitle || found.person.name,
      };
    }
    case 'dictionary': {
      if (!works.dict || !works.term) return null;
      return { ...BLANK, selectedText: works.term };
    }
    case 'strongs': {
      if (works.strongs) return { ...BLANK, strongsId: works.strongs.id };
      if (works.strongsSearch) return { ...BLANK, strongsSearch: works.strongsSearch };
      return null;
    }
  }
}

/**
 * The tapped Greek or Hebrew word the Dictionary can go back to, when the
 * subject came from one. Only the card can: a window keeps its details in
 * storage, which has no place for a word's grammar, so there the Dictionary
 * opens on the English gloss like any other subject.
 */
function tappedWord(works: WorksResolution | null, windowId: string | null) {
  return !windowId && works?.strongs?.morph ? works.strongs : null;
}

/** Can the Dictionary tab open something for this subject? */
export function dictionaryAvailable(works: WorksResolution | null, inWindow: boolean): boolean {
  return !!works?.dict || (!inWindow && !!works?.strongs?.morph);
}

// --- The subject the tabs are carrying ------------------------------------

/**
 * The resolution the last tab switch opened from.
 *
 * Each work used to work out its own subject from the title it was handed, and
 * a title is not a subject: "Herod" answers for three men, and asked by name
 * with no verse to go on the resolver returns whichever of them is mentioned
 * most. So leaving the bio for another tab and coming back landed on Herod
 * Antipas instead of the Herod you opened. Holding the resolution here means
 * the tabs carry the subject rather than re-deriving it at every hop.
 *
 * Lives for as long as the card does; `clearCarriedWorks` drops it.
 */
let carried: WorksResolution | null = null;

/** How a work names what it is showing. Ids only — a name is exactly what
 *  cannot tell two people called Mary apart. */
function carriedKey(work: WorkKey, w: WorksResolution): string | null {
  switch (work) {
    case 'encyclopedia':
      return w.entry ? `${w.entry.placeId ?? ''}|${w.entry.entryId ?? ''}` : null;
    case 'topical':
      return w.topic ? String(w.topic.id) : null;
    case 'people':
      return w.person ? w.person.person.id : null;
    case 'dictionary':
      return w.term || null;
    case 'strongs':
      return w.strongs?.id ?? (w.strongsSearch ? `search:${w.strongsSearch}` : null);
  }
}

/**
 * The carried resolution, but only if it is the one this view was opened from.
 *
 * `key` is what the caller is showing, in the same shape `carriedKey` produces.
 * Navigate on within a work — follow a link, walk to a relative — and the ids
 * stop agreeing, so the caller resolves afresh, which is what it should do.
 */
export function carriedWorks(work: WorkKey, key: string | null): WorksResolution | null {
  if (!carried || !key) return null;
  return carriedKey(work, carried) === key ? carried : null;
}

export function clearCarriedWorks(): void {
  carried = null;
}

/**
 * Take the lookup card down and drop every work's state with it, so reopening
 * later starts clean rather than on whatever was last on screen. The card's ×
 * and Voice Control's "close" both come here.
 */
export function closeLookupCard(): void {
  clearCarriedWorks();
  isbeModalStore.close();
  navesModalStore.close();
  personModalStore.close();
  lexicalModalStore.close();
  strongsModalStore.close();
  lookupStore.close();
  lookupReader.set(MAIN_READER);
}

/**
 * Show `work` for the subject currently resolved in `works`.
 *
 * Returns false when there was nothing to open, so the caller can leave the
 * current view alone rather than closing it onto nothing.
 */
export function openWorkSubject(
  work: WorkKey,
  works: WorksResolution | null,
  clickedWord: string,
  windowId: string | null,
): boolean {
  // Back to the tapped word's grammar, if that is where this subject started.
  const tapped = work === 'dictionary' ? tappedWord(works, windowId) : null;
  if (tapped) {
    carried = works;
    lexicalModalStore.open({
      selectedText: tapped.word ?? '',
      strongsId: tapped.id,
      morphologyData: tapped.morph ?? null,
      lexicalEntries: null,
    });
    return true;
  }

  const state = subjectState(work, works);
  if (!state) return false;

  // Hand the subject to whatever opens next, so it inherits the resolution
  // rather than deriving a fresh one from the name.
  carried = works;

  if (windowId) {
    if (!worksInWindow(work)) return false;
    windowStore.setWindowContent(windowId, WINDOW_TYPE[work], state);
    return true;
  }

  switch (work) {
    case 'encyclopedia': {
      const entry = works!.entry!;
      isbeModalStore.open({
        kind: entry.kind,
        entryId: entry.entryId,
        placeId: entry.placeId ?? null,
        primaryName: entry.primaryName,
      });
      return true;
    }
    case 'topical': {
      const topic = works!.topic!;
      navesModalStore.open({ topicId: topic.id, primaryName: topic.name });
      return true;
    }
    case 'people': {
      const found = works!.person!;
      personModalStore.open({
        lookup: found,
        primaryName: found.person.displayTitle || found.person.name,
        clickedWord,
      });
      return true;
    }
    case 'dictionary': {
      lexicalModalStore.open({
        selectedText: works!.term,
        strongsId: undefined,
        morphologyData: null,
        lexicalEntries: null,
      });
      return true;
    }
    case 'strongs': {
      const found = works!.strongs;
      strongsModalStore.open({ strongsId: found?.id ?? null, search: found ? null : works!.strongsSearch });
      return true;
    }
  }
}

/**
 * A tapped Greek or Hebrew word's Strong's entry, from the number under it in
 * the ring. The word and its grammar ride along, so the Dictionary tab beside
 * the entry goes back to them; the other works are worked out from the
 * entry's gloss once it opens.
 */
export function openStrongsWord(strongsId: string, word: string, morph: DBMorphology | null): void {
  openWorkSubject('strongs', { ...EMPTY_WORKS, strongs: { id: strongsId, word, morph } }, word, null);
}

/**
 * A Strong's entry on another work's back trail: where a name tapped in it was
 * followed from. Holds the entry as it stood, so stepping back finds it there.
 */
export interface StrongsStop {
  strongsId: string;
  name: string;
  tab: EntryTab;
  scrollTop: number;
  view?: EntryView;
  /** The entries walked through on the way to that one. */
  trail: { id: string; name: string }[];
}

/** Is this step of a back trail a Strong's entry, rather than the work's own? */
export function isStrongsStop(stop: object): stop is StrongsStop {
  return 'strongsId' in stop;
}

/**
 * A name tapped among an entry's KJV renderings: its bio, place or article,
 * with the entry it came from as the first step of the back trail. The Strong's
 * tab leads back to it too, so `strongs` rides along like any tab switch.
 */
export function openNameFromStrongs(
  target: NameTarget,
  from: StrongsStop,
  strongs: WorksResolution['strongs'],
  windowId: string | null,
): void {
  const works: WorksResolution = {
    ...EMPTY_WORKS,
    strongs,
    ...(target.work === 'people' ? { person: target.person } : { entry: target.entry }),
  };
  carried = works;
  const trail = [from];
  if (windowId) {
    windowStore.setWindowContent(windowId, WINDOW_TYPE[target.work], { ...subjectState(target.work, works), trail });
  } else if (target.work === 'people') {
    const { person } = target.person;
    const name = person.displayTitle || person.name;
    personModalStore.open({ lookup: target.person, primaryName: name, clickedWord: person.name, trail });
  } else {
    const { kind, entryId, placeId, primaryName } = target.entry;
    isbeModalStore.open({ kind, entryId, placeId: placeId ?? null, primaryName, trail });
  }
}

/** Step back to the Strong's entry a trail started from, as it was left. */
export function returnToStrongs(stop: StrongsStop, windowId: string | null): void {
  if (windowId) {
    const { strongsId, tab, scrollTop, trail } = stop;
    windowStore.setWindowContent(windowId, WINDOW_TYPE.strongs, {
      ...BLANK,
      strongsId,
      tab,
      scrollTop,
      scrollFor: strongsId,
      trail,
    });
    return;
  }
  strongsModalStore.open({ strongsId: stop.strongsId, restore: stop });
}

/**
 * Show `work`'s A–Z contents rather than a subject — what the tabs do while you
 * are already browsing an index, where there is no subject to carry across.
 */
export function openWorkIndex(work: WorkKey, windowId: string | null): boolean {
  // An A–Z list has no subject, so there is nothing left to carry.
  carried = null;

  if (windowId) {
    if (!worksInWindow(work)) return false;
    windowStore.setWindowContent(windowId, WINDOW_TYPE[work], { ...BLANK });
    return true;
  }

  switch (work) {
    case 'encyclopedia':
      isbeModalStore.open({ kind: 'entry', entryId: null, placeId: null, primaryName: '' });
      return true;
    case 'topical':
      navesModalStore.open({ topicId: null, primaryName: '' });
      return true;
    case 'people':
      personModalStore.open({});
      return true;
    case 'strongs':
      strongsModalStore.open({ strongsId: null });
      return true;
    // The dictionary has no contents list to open onto.
    case 'dictionary':
      return false;
  }
}

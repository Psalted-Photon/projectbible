/**
 * KJV renderings that are names, and what each one opens.
 *
 * A number's KJV renderings are printed as pills. One that names a person opens
 * their bio, a place its article, and a name the encyclopedia alone covers its
 * article there. Everything else, ordinary words included, stays plain.
 *
 * The number itself settles which person: Strong's gives each spelling of a
 * name its own number, and the verses carrying that number are where that man
 * is. Asking by name alone would open the best known Shallum every time.
 */

import {
  entryForNames,
  peopleInVerses,
  placeInVerses,
  type IsbeResolution,
  type PersonLookupResult,
  type VerseRef,
} from '../../adapters/lexicon-lookup';
import { loadStrongsVerses } from '../strongsUsage';
import type { Rendering, StrongsEntryData } from './entry';

export type NameTarget =
  | { work: 'people'; person: PersonLookupResult }
  | { work: 'encyclopedia'; entry: IsbeResolution };

/** The one way a pill is named, so a pill finds its own target again. */
export const renderingKey = (r: Rendering): string => r.text + (r.marker ?? '');

/** The people pack lists these as other names for Paul and Barnabas, from the
 *  crowd at Lystra. The gods are who the word means. */
const NOT_THEIR_NAME = new Set(['jupiter', 'mercurius']);
/** Filed as another name for Canaan, which is not what the word means. */
const NOT_A_PLACE = new Set(['gentile']);

/**
 * The names in a pill, or none when it isn't only names.
 *
 * Strong's prints some with notes: "Juda(-h, -s); Jude" is four spellings,
 * "Janum (from the margin)" is one. A pill with an ordinary word in it ("of
 * Alexandria", "without God") is not a name.
 */
export function namesIn(text: string): string[] {
  const names: string[] = [];
  const tidy = text
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'Ae')
    .replace(/[{}]/g, '')
    .replace(/^Red \(?sea\)?$/, 'Red Sea')
    .replace(/^.*:--/, '') // "also an Israelite:--Jacob"
    .replace(/\. [a-z]$/, ''); // "Vashti. z"
  for (const part of tidy.split(';')) {
    const m = /^([A-Z][A-Za-z']+(?:-[A-Za-z']+)*(?: [A-Z][A-Za-z'-]+)*)\s*((?:\([^)]*\)\s*)*)$/.exec(part.trim());
    if (!m) return [];
    names.push(m[1]);
    for (const [, ending] of m[2].matchAll(/-([a-z]+)(?=[,)])/g)) names.push(m[1] + ending);
  }
  return [...new Set(names)];
}

type NameKind = 'person' | 'place' | 'group' | 'other' | null;

/** What the part-of-speech code says a proper name is of: "N:N-M-P" is a
 *  person, "N:N--L" a location, "N:N--LG" its people. Null for a common word. */
export function nameKind(partOfSpeech: string): NameKind {
  const ends = [...(partOfSpeech ?? '').matchAll(/\bN:[^\s/]*/g)].map((m) => m[0].slice(-2));
  if (!ends.length) return null;
  if (ends.includes('-P')) return 'person';
  if (ends.includes('-L')) return 'place';
  if (ends.some((e) => /^[PLT]G$/.test(e))) return 'group';
  return 'other';
}

/** "Jebusite", "Dedanim", "Ethiopian": a people, even where one man bears it. */
const PEOPLE_ENDING = /(?:ites?|ims?|ians?)$/i;

async function targetFor(names: string[], kind: NameKind, verses: VerseRef[]): Promise<NameTarget | null> {
  const lower = names.map((n) => n.toLowerCase());

  const person = async (ownNameOnly: boolean): Promise<NameTarget | null> => {
    if (lower.some((n) => NOT_THEIR_NAME.has(n))) return null;
    // With no verses, only a word marked as a person's name is taken for one.
    if (!verses.length && kind !== 'person') return null;
    const found = (await peopleInVerses(names, verses)).filter(
      (p) => !ownNameOnly || lower.includes((p.name ?? '').toLowerCase()),
    );
    if (!found.length) return null;
    const [best, ...alternates] = found;
    return { work: 'people', person: { person: best, alternates, matchedByVerse: verses.length > 0 } };
  };
  const place = async (): Promise<NameTarget | null> => {
    if (lower.some((n) => NOT_A_PLACE.has(n)) || (!verses.length && kind !== 'place')) return null;
    const entry = await placeInVerses(names, verses);
    return entry && { work: 'encyclopedia', entry };
  };
  const article = async (): Promise<NameTarget | null> => {
    const entry = await entryForNames(names);
    return entry && { work: 'encyclopedia', entry };
  };

  switch (kind) {
    case 'person':
      return (await person(false)) ?? (await place()) ?? (await article());
    case 'place':
      return (await place()) ?? (await person(true)) ?? (await article());
    case 'group':
      return (names.some((n) => PEOPLE_ENDING.test(n)) ? null : await person(true)) ?? (await article()) ?? (await place());
    case 'other':
      return (await person(false)) ?? (await article()) ?? (await place());
    default:
      return (await person(true)) ?? (await place()) ?? (await article());
  }
}

/** What each of an entry's name pills opens, by renderingKey. Pills that open
 *  nothing are left out. */
export async function loadNameTargets(
  entry: Pick<StrongsEntryData, 'id' | 'partOfSpeech'>,
  renderings: Rendering[],
): Promise<Map<string, NameTarget>> {
  const out = new Map<string, NameTarget>();
  const pills = renderings.map((r) => ({ key: renderingKey(r), names: namesIn(r.text) })).filter((p) => p.names.length);
  if (!pills.length) return out;
  const kind = nameKind(entry.partOfSpeech ?? '');
  const verses = await loadStrongsVerses(entry.id).catch(() => []);
  await Promise.all(
    pills.map(async ({ key, names }) => {
      const target = await targetFor(names, kind, verses);
      if (target) out.set(key, target);
    }),
  );
  return out;
}

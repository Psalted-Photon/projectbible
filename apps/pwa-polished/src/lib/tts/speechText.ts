/**
 * Pack HTML as paragraphs Read Aloud can speak — commentaries, devotionals.
 *
 * Works from the raw stored text, not the linkified copy on screen: the app's
 * own reference spans are display only. Footnotes are dropped, the way verse
 * footnotes are dropped from scripture, and every block element starts a new
 * paragraph so back and forward step by what the eye sees as one. The
 * commentaries mark theirs with blank lines instead, titles included.
 */
import type { CommentaryEntry } from '../../adapters/CommentaryStore';
import { sayReferences } from './spokenRefs';

/** A paragraph to read. A title takes a longer pause after it. */
export type SpokenParagraph = string | { title: string };

/** Elements whose start or end is a paragraph break. */
const BLOCKS = new Set([
  'p', 'div', 'blockquote', 'li', 'item', 'list', 'ul', 'ol', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'table', 'tr', 'row', 'title', 'section', 'article', 'dt',
  'dd', 'figure', 'hr',
]);

/** Elements that are never read: footnotes and anything that is not text. */
const SILENT = new Set(['note', 'script', 'style', 'sup', 'svg', 'img', 'figure', 'template']);

/** Paragraph break marker inside the flattened text; never in pack text. */
const BREAK = String.fromCharCode(0x2029);

export function htmlToSpeechParagraphs(html: string | null | undefined): SpokenParagraph[] {
  if (!html) return [];
  // DOMParser builds an inert document: nothing runs and nothing loads.
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  if (!body) return [];

  for (const el of Array.from(body.querySelectorAll('*'))) {
    const tag = el.tagName.toLowerCase();
    if (SILENT.has(tag)) {
      el.remove();
    } else if (tag === 'br' || tag === 'lb') {
      el.replaceWith(BREAK);
    } else if (tag === 'td' || tag === 'th' || tag === 'cell') {
      el.after(' ');
    } else if (BLOCKS.has(tag)) {
      // OSIS writes its paragraphs as empty start and end markers
      // (<div sID/> … <div eID/>), so both edges have to break.
      el.before(BREAK);
      el.after(BREAK);
    }
  }

  return textToSpeechParagraphs(body.textContent ?? '');
}

/** Flattened text, cut at its breaks and blank lines, as it is spoken. */
export function textToSpeechParagraphs(text: string): SpokenParagraph[] {
  const paragraphs = text
    .replace(/\n[^\S\n]*\n\s*/g, BREAK)
    .split(BREAK)
    .map(tidy)
    .filter((p) => /[\p{L}\p{N}]/u.test(p));
  return paragraphs.map((p, i) =>
    // The last paragraph has nothing under it to be the title of.
    i < paragraphs.length - 1 && isTitle(p) ? { title: sayReferences(sayTitle(p)) } : sayReferences(p),
  );
}

/** Longest a title runs in the packs, with room to spare. */
const TITLE_MAX = 160;

const LITTLE_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'is', 'of', 'on', 'or', 'the', 'to', 'with',
]);

/**
 * Is this paragraph a title? The packs don't say, so it goes by how titles are
 * set: all capitals ("BORN AGAIN"), or every main word capitalized ("Verse 3",
 * "The Vision of the Temple. ( b. c. 574.)"). A line that only lacks a stop is
 * not enough: the packs are full of poetry.
 */
function isTitle(p: string): boolean {
  if (p.length > TITLE_MAX || /^["'“‘[]/.test(p)) return false;
  if (inCapitals(p)) return true;
  if (/[,;:\u2013\u2014-]$|["”’]$/.test(p)) return false;
  const main = (p.replace(/\([^)]*\)/g, '').match(/\p{L}[\p{L}’']*/gu) ?? [])
    .filter((w) => w.length > 3 && !LITTLE_WORDS.has(w));
  if (main.length === 0 || (main.length === 1 && /[.!?]$/.test(p))) return false;
  return main.every((w) => /^\p{Lu}/u.test(w));
}

/** All capitals, but for the ending of a "2ND" and the like. */
function inCapitals(p: string): boolean {
  return /\p{Lu}{2}/u.test(p) && !/\p{Ll}/u.test(p.replace(/\d+(?:st|nd|rd|th)/gi, ''));
}

const PARTS: Record<string, string> = {
  I: 'one', II: 'two', III: 'three', IV: 'four', V: 'five', VI: 'six', VII: 'seven', VIII: 'eight', IX: 'nine', X: 'ten',
};

/**
 * A title in capitals, put in ordinary ones: a voice can spell capitals out,
 * and the name fixes only know "Saul", not "SAUL". "(II)" is said "part two",
 * and a leading "II." is said "two".
 */
function sayTitle(p: string): string {
  const numbered = p
    .replace(/\s*\((I{1,3}|I?V|VI{0,3}|I?X)\)$/, (_, n: string) => `, part ${PARTS[n]}`)
    .replace(/^(I{1,3}|I?V|VI{0,3}|I?X)\.\s+/, (_, n: string) => `${PARTS[n][0].toUpperCase()}${PARTS[n].slice(1)}. `);
  if (!inCapitals(p)) return numbered;
  return numbered.replace(/\p{Lu}[\p{Lu}’']*/gu, (w, at: number) => {
    if (w.length > 1 && PARTS[w]) return PARTS[w];
    const low = w.toLowerCase();
    if (/\d$/.test(numbered.slice(0, at))) return low; // the "nd" of "2nd"
    return at > 0 && !/[.:;?!]\s*$/.test(numbered.slice(0, at)) && LITTLE_WORDS.has(low) ? low : w[0] + low.slice(1);
  });
}

/** What the pack builders left behind when they took references out. */
function tidy(text: string): string {
  return text
    .replace(/\(\s*[;,.\s]*\)/g, '')
    .replace(/[,;]\s*(?=\.(?!\.))/g, '')
    .replace(/(?:\s*[;,]){2,}/g, ';')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/(?<!\.)\.\.(?!\.)/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:]+/, '')
    .trim();
}

/** "Verse 16", "Verses 16 to 18", or the chapter's own commentary. */
function verseLabel(entry: CommentaryEntry): string {
  if (entry.verseStart === 0) return 'Chapter commentary';
  if (entry.verseEnd && entry.verseEnd !== entry.verseStart) {
    return `Verses ${entry.verseStart} to ${entry.verseEnd}`;
  }
  return `Verse ${entry.verseStart}`;
}

/**
 * Commentary entries as paragraphs, in the order given.
 *
 * Each entry is announced before its body: the verse when it changes, and the
 * commentator when it changes. A commentator's work title is said only the
 * first time they are heard, since every entry carries the same one.
 */
export function commentaryParagraphs(
  entries: CommentaryEntry[],
  opts: { verses?: boolean } = {},
): SpokenParagraph[] {
  const out: SpokenParagraph[] = [];
  const titled = new Set<string>();
  let lastVerse = '';
  let lastAuthor = '';
  for (const entry of entries) {
    const body = htmlToSpeechParagraphs(entry.text);
    // Adam Clarke opens each entry with its verse, which is said already.
    const opening = body[0];
    if (typeof opening === 'object' && opening.title.toLowerCase() === `verse ${entry.verseStart}`) body.shift();
    if (body.length === 0) continue;

    const parts: string[] = [];
    const verse = verseLabel(entry);
    if (opts.verses !== false && verse !== lastVerse) parts.push(verse);
    if (entry.author !== lastAuthor) {
      const title = entry.title?.trim();
      parts.push(
        title && !entry.author.includes(title) && !titled.has(entry.author)
          ? `${entry.author}, ${title}`
          : entry.author,
      );
      titled.add(entry.author);
    }
    lastVerse = verse;
    lastAuthor = entry.author;

    if (parts.length) out.push({ title: parts.join('. ') + '.' });
    out.push(...body);
  }
  return out;
}

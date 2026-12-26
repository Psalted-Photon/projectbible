/**
 * Bible references as they are said: "(Jn 3:15)" is "John three fifteen", with
 * a short pause on each side.
 *
 * Only what the voice is given goes through here, never what is on screen. It
 * reads far more shapes than the link matcher in bibleRefs.ts, because a link
 * left out is invisible while a colon read badly is heard: Matthew Henry's
 * Roman numerals ("Rev. ii. 13"), "v. 3", "ch. iv. 6", "6:25ff.", and book
 * names shortened in ways the links don't know.
 */
import { BIBLE_BOOKS, getBookChapters, spokenBookName } from '../bibleData';
import { resolveBook } from '../bibleRefs';

// ── numbers ─────────────────────────────────────────────────────────────────

const SMALL = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 15 is "fifteen", 105 "one oh five", 119 "one nineteen". */
function words(n: number): string {
  if (n < 20) return SMALL[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${SMALL[n % 10]}` : '');
  const hundreds = words(Math.floor(n / 100));
  const rest = n % 100;
  if (rest === 0) return `${hundreds} hundred`;
  return rest < 10 ? `${hundreds} oh ${SMALL[rest]}` : `${hundreds} ${words(rest)}`;
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
const ROMAN_SHAPE = /^c?(?:xc|xl|l?x{0,4})(?:ix|iv|v?i{0,4})$/;

/** A Roman numeral's value, or null for letters that only look like one. */
function romanValue(raw: string): number | null {
  const s = raw.toLowerCase();
  if (!s || !ROMAN_SHAPE.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const here = ROMAN[s[i]];
    total += here < (ROMAN[s[i + 1]] ?? 0) ? -here : here;
  }
  return total;
}

// ── book names ──────────────────────────────────────────────────────────────

/** Short forms the packs use that the link matcher doesn't know, and books outside its 66. */
const EXTRA_BOOKS: Record<string, string> = {
  sol: 'Song of Solomon', phi: 'Philippians', jde: 'Jude', zac: 'Zechariah', math: 'Matthew',
  jona: 'Jonah', cantic: 'Song of Solomon', canticles: 'Song of Solomon', esa: 'Isaiah',
  tob: 'Tobit', tobit: 'Tobit', sir: 'Sirach', sirach: 'Sirach', ecclus: 'Ecclesiasticus',
  ecclesiasticus: 'Ecclesiasticus', wis: 'Wisdom', wisd: 'Wisdom', wisdom: 'Wisdom',
  baruch: 'Baruch', judith: 'Judith',
};
const EXTRA_NUMBERED: Record<string, string> = {
  mac: 'Maccabees', macc: 'Maccabees', maccabees: 'Maccabees', esd: 'Esdras', esdras: 'Esdras',
};
const NUMBERED_BASES = [...new Set(BIBLE_BOOKS.flatMap((b) => b.name.match(/^[123] (.+)$/)?.[1] ?? []))];
const PLAIN_NAMES = BIBLE_BOOKS.map((b) => b.name).filter((n) => !/^\d/.test(n));
const KNOWN = new Set(BIBLE_BOOKS.map((b) => b.name));
const ORDINALS: Record<string, string> = {
  '1': '1', '2': '2', '3': '3', i: '1', ii: '2', iii: '3',
  '1st': '1', '2nd': '2', '3rd': '3', first: '1', second: '2', third: '3',
};

/** The one name a cut-short spelling can be ("Levit", "Ephes"), or null. */
function onlyStart(names: string[], base: string): string | null {
  if (base.length < 4) return null;
  const hits = names.filter((n) => n.toLowerCase().startsWith(base));
  return hits.length === 1 ? hits[0] : null;
}

function bookFor(number: string | undefined, name: string, chapter: number): string | null {
  const base = name.toLowerCase().replace(/\s+/g, ' ');
  if (number) {
    const n = ORDINALS[number.toLowerCase()];
    const known = resolveBook(`${n} ${base}`);
    if (known && /^\d/.test(known)) return known;
    const rest = EXTRA_NUMBERED[base] ?? onlyStart(NUMBERED_BASES, base);
    return rest ? `${n} ${rest}` : null;
  }
  // "Jud" is Judges in most of the packs; Jude has the one chapter.
  if (base === 'jud' && chapter > 1) return 'Judges';
  const known = resolveBook(base) ?? EXTRA_BOOKS[base] ?? onlyStart(PLAIN_NAMES, base);
  return known && !/^\d/.test(known) ? known : null;
}

function chapterFits(book: string, chapter: number): boolean {
  return chapter >= 1 && (!KNOWN.has(book) || chapter <= getBookChapters(book));
}

/** Short forms that are also words or other abbreviations: a book only when a chapter and verse follow. */
const NEEDS_VERSE = new Set([
  'is', 'am', 'he', 'so', 'ho', 'la', 'le', 'de', 'da', 'pro', 're', 'na', 'ha', 'ca', 'act', 'mar', 'col', 'sol',
]);

// ── reading the numbers ─────────────────────────────────────────────────────

/** One item of a list: 3:16, 3:16-18, 3:16-4:2, or a further verse on its own. */
interface Item {
  chapter: number | null;
  verse: number;
  toChapter: number | null;
  toVerse: number | null;
  following: boolean;
}

const DASH = '[-\u2010-\u2015\u00ad]';
/** "4a" and "4b" are said "four"; "25f." and "25ff." are "twenty-five and following". */
const VERSE_END = '(?:([a-d])(?![A-Za-z])|(ff?)(?![A-Za-z])\\.?)?';
const CV = new RegExp(
  `(\\d{1,3}):(\\s?)(\\d{1,3})(?!\\d)${VERSE_END}(?:${DASH}(?:(\\d{1,3}):)?(\\d{1,3})(?!\\d|:\\d)${VERSE_END})?`, 'y');
const ROMAN_CV = new RegExp(
  `([ivxlc]{1,8}|[IVXLC]{1,8})[.:,]\\s?(\\d{1,3})(?!\\d|:\\d)${VERSE_END}(?:${DASH}(\\d{1,3})(?!\\d|:\\d)${VERSE_END})?`, 'y');
const BARE = new RegExp(`(\\d{1,3})(?!\\d|:\\d)${VERSE_END}(?:${DASH}(\\d{1,3})(?!\\d|:\\d)${VERSE_END})?(?![A-Za-z])`, 'y');
const SEPARATOR = /\s*[;,]\s*(?:(?:and|&)\s+)?|\s+(?:and|&)\s+/y;

function at(re: RegExp, text: string, pos: number): RegExpExecArray | null {
  re.lastIndex = pos;
  return re.exec(text);
}

function readCv(text: string, pos: number): { item: Item; end: number } | null {
  const m = at(CV, text, pos);
  if (!m) return null;
  return {
    item: {
      chapter: +m[1], verse: +m[3],
      toChapter: m[6] ? +m[6] : null, toVerse: m[7] ? +m[7] : null,
      following: !!(m[5] || m[9]),
    },
    end: pos + m[0].length,
  };
}

function readRomanCv(text: string, pos: number): { item: Item; end: number } | null {
  const m = at(ROMAN_CV, text, pos);
  const chapter = m && romanValue(m[1]);
  if (!m || !chapter) return null;
  return {
    item: { chapter, verse: +m[2], toChapter: null, toVerse: m[5] ? +m[5] : null, following: !!(m[4] || m[7]) },
    end: pos + m[0].length,
  };
}

function readBare(text: string, pos: number): { item: Item; end: number } | null {
  const m = at(BARE, text, pos);
  if (!m) return null;
  // "1 Cor", "2 Peter": the number belongs to the next book.
  if (/^[1-3]$/.test(m[1]) && /^\s?[A-Z]/.test(text.slice(pos + m[0].length, pos + m[0].length + 2))) return null;
  return {
    item: { chapter: null, verse: +m[1], toChapter: null, toVerse: m[4] ? +m[4] : null, following: !!(m[3] || m[6]) },
    end: pos + m[0].length,
  };
}

/** What follows the first item: "; 4:2", ", 17", " and 18". */
function readTail(
  text: string, start: number, first: Item, fits: (chapter: number) => boolean, roman: boolean,
): { items: Item[]; end: number } {
  const items = [first];
  let end = start;
  let last = first.toVerse ?? first.verse;
  for (;;) {
    const sep = at(SEPARATOR, text, end);
    if (!sep) break;
    const pos = end + sep[0].length;
    const joined = /^\s+(?:and|&)/.test(sep[0]);
    let next = readCv(text, pos);
    // "; v. 5" can only be told from verse 5 by the semicolon.
    if (!next && roman && (sep[0].includes(';') || !/^v\./i.test(text.slice(pos, pos + 2)))) next = readRomanCv(text, pos);
    if (next && !fits(next.item.chapter!)) next = null;
    if (!next) {
      next = readBare(text, pos);
      // Verses only go up. A number after "and" is a verse only where nothing
      // is being counted: "3:10 and 13." but not "3:10 and 13 others".
      if (next && next.item.verse <= last) next = null;
      if (next && joined && !/^\s*(?:[.,;:)\]]|$)/.test(text.slice(next.end, next.end + 3))) next = null;
    }
    if (!next) break;
    items.push(next.item);
    last = next.item.toVerse ?? next.item.verse;
    end = next.end;
  }
  return { items, end };
}

// ── saying them ─────────────────────────────────────────────────────────────

/** "three fifteen". "Twenty, verse five" where "twenty five" would be heard as 25. */
function sayCv(chapter: number, verse: number, more: boolean): string {
  const c = words(chapter);
  if (chapter >= 20 && verse < 10 && (chapter % 10 === 0 || chapter > 100)) {
    return `${c}, ${more ? 'verses' : 'verse'} ${words(verse)}`;
  }
  return chapter >= 100 ? `${c}, ${words(verse)}` : `${c} ${words(verse)}`;
}

function sayRange(item: Item): string {
  let out = '';
  if (item.toVerse !== null) {
    out = ` to ${item.toChapter !== null ? sayCv(item.toChapter, item.toVerse, false) : words(item.toVerse)}`;
  }
  return item.following ? `${out} and following` : out;
}

function sayItems(items: Item[]): string {
  let out = '';
  items.forEach((item, i) => {
    const next = items[i + 1];
    if (item.chapter !== null) {
      const more = (item.toVerse !== null && item.toChapter === null) || (!!next && next.chapter === null);
      out += (i ? ', ' : '') + sayCv(item.chapter, item.verse, more);
    } else {
      out += (!next || next.chapter !== null ? ' and ' : ', ') + words(item.verse);
    }
    out += sayRange(item);
  });
  return out;
}

/** "verse three", "verses three to five and nine". */
function sayVerses(items: Item[]): string {
  const [first, ...rest] = items;
  const many = rest.length > 0 || first.toVerse !== null;
  let out = `${many ? 'verses' : 'verse'} ${words(first.verse)}${sayRange(first)}`;
  rest.forEach((item, i) => {
    out += item.chapter !== null
      ? `, ${sayCv(item.chapter, item.verse, false)}`
      : (i === rest.length - 1 ? ' and ' : ', ') + words(item.verse);
    out += sayRange(item);
  });
  return out;
}

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

// ── finding them ────────────────────────────────────────────────────────────

/** Where a pause goes. Turned into a comma, or nothing where the text already stops. */
const PAUSE = '\uE000';
/** Marks a reference that takes no pause of its own, so its brackets still can. */
const SOFT = '\uE001';

const NUMBER_WORD = '(?:[1-3]|III|II|I|1st|2nd|3rd|First|Second|Third)';
const START = new RegExp(
  '(?<![\\p{L}\\p{N}\\uE000])(?:' +
    '(?<chapter>[Cc]hapters?\\s|[Cc]haps?\\.\\s?|[Cc]hs?\\.\\s?)(?=\\d|[ivxlc])' +
    '|(?<!\\b(?:Tr|Hom|Evan|Serm|Antiq?|[Ll]ib|[Cc]ap)\\.,?\\s)(?<verse>[Vv]erses?\\s|[Vv]ers?\\.\\s?|[Vv]ss?\\.\\s?|[Vv]v?\\.\\s?)(?=\\d)' +
    `|(?:(?<number>${NUMBER_WORD})\\.?\\s?)?(?<name>Song of (?:Solomon|Songs)|[A-Z][A-Za-z]{1,14})(?<gap>[.:]?\\s{0,2})(?:,?\\s?(?:[Cc]hapter|[Cc]hap\\.|[Cc]h\\.)\\s?)?(?=\\d|[ivxlc]|[IVXLC]+[.:])` +
    '|(?=\\d{1,3}:\\s?\\d)' +
  ')', 'gu');

interface Said { words: string; end: number; pause: boolean }

/** A chapter with no verse: "Ro 14", "Isa. liii.", "Psalms 120-134". */
function sayChapterOnly(text: string, pos: number, book: (chapter: number) => string | null, gap: string, short: string): Said | null {
  const m = at(/(\d{1,3})(?:[-\u2010-\u2015\u00ad](\d{1,3}))?(?!\d|:\d|[A-Za-z%°])|([ivxlc]{1,8})(?![A-Za-z])/y, text, pos);
  if (!m) return null;
  if (NEEDS_VERSE.has(short)) return null;
  let end = pos + m[0].length;
  const chapter = m[3] ? romanValue(m[3]) : +m[1];
  if (!chapter) return null;
  if (m[3]) {
    // A lone letter needs its period to be a numeral, and the period stays
    // only where it also ends the sentence.
    if (text[end] !== '.') {
      if (m[3].length === 1) return null;
    } else if (!/^\.(?:\s+[A-Z"“]|\s*$)/.test(text.slice(end, end + 4))) {
      end++;
    }
  } else if (/^\s(?:years?|days?|months?|men|times|miles|hundred|thousand)\b/.test(text.slice(end, end + 10))) {
    return null;
  }
  const name = book(chapter);
  if (!name) return null;
  const to = m[2] ? +m[2] : null;
  const range = to ? `${words(chapter)} to ${words(to)}` : words(chapter);
  // "Philemon: 11-25" and "Jude 5" are verses of a book with one chapter.
  if (KNOWN.has(name) && getBookChapters(name) === 1 && (chapter > 1 || to)) {
    return { words: `${spokenBookName(name)}, ${to ? 'verses' : 'verse'} ${range}`, end, pause: true };
  }
  if (gap.includes(':') || !chapterFits(name, chapter)) return null;
  return { words: `${spokenBookName(name)} ${range}`, end, pause: true };
}

function sayBook(text: string, m: RegExpExecArray): Said | null {
  const { number, name, gap } = m.groups!;
  const pos = m.index + m[0].length;
  const short = name.toLowerCase();
  const book = (chapter: number) => bookFor(number, name, chapter);

  const cv = readCv(text, pos);
  // "So v. 16" is a word and a verse; "So. v. 16" would be the Song.
  const roman = !cv && (!NEEDS_VERSE.has(short) || gap.startsWith('.')) ? readRomanCv(text, pos) : null;
  const first = cv ?? roman;
  if (!first) return sayChapterOnly(text, pos, book, gap, number ? '' : short);

  const found = book(first.item.chapter!);
  if (!found || !chapterFits(found, first.item.chapter!)) return null;
  const { items, end } = readTail(text, first.end, first.item, (c) => chapterFits(found, c), !!roman);
  return { words: `${spokenBookName(found)} ${sayItems(items)}`, end, pause: true };
}

function sayChapter(text: string, m: RegExpExecArray): Said | null {
  const pos = m.index + m[0].length;
  const upper = /^C/.test(m[0]);
  const fits = (c: number) => c >= 1 && c <= 150;
  const roman = readRomanCv(text, pos);
  const first = readCv(text, pos) ?? roman;
  if (first && fits(first.item.chapter!)) {
    const { items, end } = readTail(text, first.end, first.item, fits, !!roman);
    const said = `chapter ${words(first.item.chapter!)}, ${sayVerses(items)}`;
    return { words: upper ? capital(said) : said, end, pause: true };
  }
  const only = sayChapterOnly(text, pos, () => 'chapter', '', '');
  if (!only) return null;
  const said = / to /.test(only.words) ? only.words.replace('chapter', 'chapters') : only.words;
  return { words: upper ? capital(said) : said, end: only.end, pause: false };
}

function sayVerse(text: string, m: RegExpExecArray): Said | null {
  const first = readBare(text, m.index + m[0].length);
  if (!first) return null;
  const { items, end } = readTail(text, first.end, first.item, (c) => c <= 150, false);
  const said = sayVerses(items);
  return { words: /^V/.test(m[0]) ? capital(said) : said, end, pause: false };
}

/** "3:16; 4:2" with no book, and Josephus's "18:4:6". */
function sayNumbers(text: string, m: RegExpExecArray): Said | null {
  const parts = at(/\d{1,3}(?::\d{1,3}){2,}(?![\d:])/y, text, m.index);
  if (parts) {
    return { words: parts[0].split(':').map((n) => words(+n)).join(' '), end: m.index + parts[0].length, pause: true };
  }
  const first = readCv(text, m.index);
  if (!first) return null;
  const { items, end } = readTail(text, first.end, first.item, (c) => c <= 150, false);
  return { words: sayItems(items), end, pause: true };
}

/** "In 1 Corinthians Paul says": a numbered book named without a chapter. */
const NUMBERED_NAME = new RegExp(
  `(?<![\\p{L}\\p{N}:.-])(?<!(?:chapter|verses?|\\d[,;:]?)\\s)([123])\\s?(${[...NUMBERED_BASES, 'Maccabees', 'Esdras'].join('|')})(?!\\p{L})`, 'gu');

/** The text as it should be spoken, references and all. */
export function sayReferences(input: string): string {
  if (!/\d|\s[ivxlc]+\./.test(input)) return input;
  // Bullinger wraps his: "#Joh 3:16|".
  const text = input.replace(/#(?=[1-3]?\s?[A-Z])/g, '').replace(/(\d)\s*\|/g, '$1 ');

  let out = '';
  let done = 0;
  START.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = START.exec(text)) !== null) {
    const g = m.groups!;
    const said = g.name ? sayBook(text, m)
      : g.chapter ? sayChapter(text, m)
      : g.verse ? sayVerse(text, m)
      : sayNumbers(text, m);
    if (!said) {
      START.lastIndex = m.index + 1;
      continue;
    }
    const mark = said.pause ? PAUSE : SOFT;
    // "cf." is only ever read out in front of a reference.
    out += text.slice(done, m.index).replace(/\b([Cc])f\.?\s*$/, (_, c: string) => (c === 'C' ? 'Compare ' : 'compare '));
    out += mark + said.words + mark;
    // A reference run straight into the next word still needs its space.
    if (/[\p{L}\p{N}]/u.test(text[said.end] ?? '')) out += ' ';
    done = said.end;
    START.lastIndex = said.end;
  }
  out += text.slice(done);
  out = out.replace(NUMBERED_NAME, (_, n: string, name: string) => spokenBookName(`${n} ${name}`));
  return placePauses(out);
}

/** Pause marks as commas, unless the text already stops there. */
function placePauses(marked: string): string {
  if (!marked.includes(PAUSE) && !marked.includes(SOFT)) return marked;
  return marked
    // Brackets round a reference are heard as a pause, not said.
    .replace(/[([{]([^()[\]{}]*[\uE000\uE001][^()[\]{}]*)[)\]}]/g, `${PAUSE}$1${PAUSE}`)
    .replace(/\uE001/g, '')
    .replace(/[\s\uE000]*\uE000[\s\uE000]*/g, (run, pos: number, all: string) => {
      // A few characters each way are enough, and an entry can be very long.
      const before = all.slice(Math.max(0, pos - 6), pos);
      const after = all.slice(pos + run.length, pos + run.length + 3);
      if (!before || !after) return '';
      if (/^[.,;:!?)\]}”’]|^["'](?:\W|$)/.test(after)) return '';
      if (/(?:^|\s)["']$|[“‘([{]$/.test(before)) return '';
      if (/[.,;:!?\u2013\u2014-]["'”’)]*$/.test(before)) return ' ';
      return ', ';
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

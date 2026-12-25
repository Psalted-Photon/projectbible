#!/usr/bin/env node

/**
 * Build the reading plan maker's data file from packs/starter.sqlite.
 *
 * The plan maker (src/lib/planMaker/engine.ts) balances days by how long they
 * take to read, and splits a long chapter only where a section begins. This
 * writes what it needs and nothing more: for each chapter, the verse every
 * section starts on and how many characters of the NET that section holds.
 * No Bible text and no heading text goes in the file.
 *
 * Sections begin where the NET or the BSB has a heading. The NET alone leaves
 * whole long chapters (Jeremiah 51, Genesis 24, Acts 7) with nowhere to split.
 *
 * A section too long to be evened out (over LONG_SECTION) also gets "soft"
 * stops: verses inside it that follow the end of a sentence. The engine uses
 * those only when it has to.
 *
 * Length is counted on what Read Aloud would say (extractSpeechText), so
 * footnotes and headings don't make a chapter look longer than it is.
 *
 * Output: apps/pwa-polished/src/lib/planMaker/sections.json
 *
 *   { "v": 2,
 *     "books": [ { "b": "Genesis", "w": 38262,
 *       "c": [ [verses, [start, chars, start, chars, ...]], ... ] }, ... ],
 *     "harmony": [ [chars, ...], ... ] }
 *
 * `w` is the book's word count. A start below zero is a soft stop at that
 * verse. `harmony` is the length of each passage of each section of
 * src/data/robertson-harmony.json, in the same order.
 *
 * Usage: npx tsx scripts/build-plan-sections.mjs
 * Rerun after the starter pack's NET or headings, or the harmony, change.
 */

import Database from 'better-sqlite3';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { BIBLE_BOOKS, normalizeBookName } from '../apps/pwa-polished/src/lib/bibleData.ts';
import { extractSpeechText } from '../apps/pwa-polished/src/lib/verseRendering.ts';

/** Characters. Longer than about two and a half minutes read aloud. */
const LONG_SECTION = 2200;
/** About how long each part of a long section comes out. */
const SOFT_PART = 1300;
const SENTENCE_END = /[.?!][”’"')\]]*$/;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(root, 'apps/pwa-polished/src/lib/planMaker/sections.json');
const db = new Database(join(root, 'packs/starter.sqlite'), { readonly: true });

const key = (book, chapter) => `${normalizeBookName(String(book))}|${chapter}`;

/** Chapter → the verses a section starts on. */
const starts = new Map();
for (const row of db
  .prepare("SELECT book, chapter, verse FROM section_headings WHERE translation IN ('net', 'bsb')")
  .all()) {
  const k = key(row.book, row.chapter);
  if (!starts.has(k)) starts.set(k, new Set());
  starts.get(k).add(row.verse);
}

/** Chapter → its verses in order. */
const verses = new Map();
for (const row of db
  .prepare("SELECT book, chapter, verse, text FROM verses WHERE translation_id = 'net' ORDER BY chapter, verse")
  .all()) {
  const k = key(row.book, row.chapter);
  if (!verses.has(k)) verses.set(k, []);
  verses.get(k).push(row);
}

let sectionCount = 0;
let softCount = 0;
let charCount = 0;
let verseCount = 0;
/** Chapter → characters read before each verse, with the chapter's total last. */
const running = new Map();

const books = BIBLE_BOOKS.map(({ name, chapters }) => {
  const c = [];
  let w = 0;
  for (let chapter = 1; chapter <= chapters; chapter++) {
    const rows = verses.get(key(name, chapter));
    if (!rows) throw new Error(`${name} ${chapter} is not in the starter pack`);
    const texts = rows.map((row, i) => {
      if (row.verse !== i + 1) throw new Error(`${name} ${chapter} skips verse ${i + 1}`);
      return extractSpeechText(row.text);
    });
    const before = [0];
    for (const text of texts) {
      before.push(before[before.length - 1] + text.length);
      w += text.split(/\s+/).filter(Boolean).length;
    }
    running.set(key(name, chapter), before);
    const length = (from, to) => before[to] - before[from - 1];

    const begin = starts.get(key(name, chapter)) ?? new Set();
    const heads = rows.map((row) => row.verse).filter((verse) => verse === 1 || begin.has(verse));
    const sections = [];
    heads.forEach((head, h) => {
      const last = h + 1 < heads.length ? heads[h + 1] - 1 : rows.length;
      sectionCount++;
      let from = head;
      let sign = 1;
      const all = length(head, last);
      if (all > LONG_SECTION) {
        const parts = Math.round(all / SOFT_PART);
        for (let part = 1; part < parts; part++) {
          const goal = (all * part) / parts;
          let best = 0;
          for (let verse = from + 1; verse <= last; verse++) {
            if (!SENTENCE_END.test(texts[verse - 2])) continue;
            if (!best || Math.abs(length(head, verse - 1) - goal) < Math.abs(length(head, best - 1) - goal)) best = verse;
          }
          if (!best) break;
          sections.push(from * sign, length(from, best - 1));
          softCount++;
          from = best;
          sign = -1;
        }
      }
      sections.push(from * sign, length(from, last));
    });
    charCount += before[rows.length];
    verseCount += rows.length;
    c.push([rows.length, sections]);
  }
  return { b: name, w, c };
});

const harmonySource = JSON.parse(
  readFileSync(join(root, 'apps/pwa-polished/src/data/robertson-harmony.json'), 'utf8'),
);
const harmony = harmonySource.map((section) =>
  section.passages.map((p) => {
    let chars = 0;
    for (let chapter = p.startChapter; chapter <= p.endChapter; chapter++) {
      const before = running.get(key(p.book, chapter));
      const last = before.length - 1;
      const from = chapter === p.startChapter ? p.startVerse : 1;
      const to = chapter === p.endChapter ? (p.endVerse ?? last) : last;
      if (from < 1 || to > last || from > to) throw new Error(`Harmony passage out of range: ${p.label}`);
      chars += before[to] - before[from - 1];
    }
    return chars;
  }),
);

const json = JSON.stringify({ v: 2, books, harmony });
writeFileSync(OUTPUT, json + '\n');
console.log(
  `${books.length} books, ${verseCount} verses, ${sectionCount} sections, ${softCount} soft stops, ` +
    `${charCount} characters → ${(json.length / 1024).toFixed(0)} KB`,
);

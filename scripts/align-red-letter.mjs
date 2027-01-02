#!/usr/bin/env node
/**
 * align-red-letter.mjs
 *
 * Places Jesus' words in each translation's pack (WEB, BSB, KJV, NET) and
 * outputs a single static JSON for the PWA.
 *
 * WEB, BSB and KJV carry their own <wj> markup (extract-wj-spans*.mjs), from
 * the same editions as their packs, so each span is found word for word in the
 * pack text (locateVerbatim). NET has none; it borrows WEB's spans through:
 *
 *   1. Normalized substring match  (fast path, works when text is close)
 *   2. Quote-region by index + word-overlap (main path)
 *      - Find all quoted regions in WEB.json verse text
 *      - Match each USFX <wj> span to a WEB.json quote region by word overlap
 *      - Map to same-indexed quote region in target translation
 *   3. First-3 / last-3 significant-word sequence scan, and later fallbacks
 *   then a pass that follows NET's own quotation marks across verses.
 *
 * Never guesses — if no strategy succeeds, the span is omitted.
 *
 * Output: apps/pwa-polished/public/red-letter-spans.json
 * Format: { "web": { "MAT:3:15": [{s,e}], ... }, "bsb": {...}, ... }
 * s/e are byte offsets in the CLEAN verse text (footnote markers stripped).
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { stripFootnotes, stripHtml, locateVerbatim } from './lib/clean-text.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');

const WJ_SPANS_PATH = join(repoRoot, 'data', 'processed', 'wj-spans-web.json');
const KJV_WJ_SPANS_PATH = join(repoRoot, 'data', 'processed', 'wj-spans-kjv.json');
const BSB_WJ_SPANS_PATH = join(repoRoot, 'data', 'processed', 'wj-spans-bsb.json');
const WEB_JSON_PATH = join(repoRoot, 'data-sources', 'WEB.json');
const PACKS_DIR = join(repoRoot, 'packs');
const OUT_PATH = join(repoRoot, 'apps', 'pwa-polished', 'public', 'red-letter-spans.json');

// ── Book name mapping ─────────────────────────────────────────────────────────
const USFM_TO_BOOK_NAMES = {
  GEN:['Genesis'],EXO:['Exodus'],LEV:['Leviticus'],NUM:['Numbers'],DEU:['Deuteronomy'],
  JOS:['Joshua'],JDG:['Judges'],RUT:['Ruth'],
  '1SA':['I Samuel','1 Samuel'],'2SA':['II Samuel','2 Samuel'],
  '1KI':['I Kings','1 Kings'],'2KI':['II Kings','2 Kings'],
  '1CH':['I Chronicles','1 Chronicles'],'2CH':['II Chronicles','2 Chronicles'],
  EZR:['Ezra'],NEH:['Nehemiah'],EST:['Esther'],JOB:['Job'],PSA:['Psalms','Psalm'],
  PRO:['Proverbs'],ECC:['Ecclesiastes'],SNG:['Song of Solomon','Song of Songs'],
  ISA:['Isaiah'],JER:['Jeremiah'],LAM:['Lamentations'],EZK:['Ezekiel'],DAN:['Daniel'],
  HOS:['Hosea'],JOL:['Joel'],AMO:['Amos'],OBA:['Obadiah'],JON:['Jonah'],
  MIC:['Micah'],NAM:['Nahum'],HAB:['Habakkuk'],ZEP:['Zephaniah'],
  HAG:['Haggai'],ZEC:['Zechariah'],MAL:['Malachi'],
  MAT:['Matthew'],MRK:['Mark'],LUK:['Luke'],JHN:['John'],ACT:['Acts'],ROM:['Romans'],
  '1CO':['I Corinthians','1 Corinthians'],'2CO':['II Corinthians','2 Corinthians'],
  GAL:['Galatians'],EPH:['Ephesians'],PHP:['Philippians'],COL:['Colossians'],
  '1TH':['I Thessalonians','1 Thessalonians'],'2TH':['II Thessalonians','2 Thessalonians'],
  '1TI':['I Timothy','1 Timothy'],'2TI':['II Timothy','2 Timothy'],
  TIT:['Titus'],PHM:['Philemon'],HEB:['Hebrews'],JAS:['James'],
  '1PE':['I Peter','1 Peter'],'2PE':['II Peter','2 Peter'],
  '1JN':['I John','1 John'],'2JN':['II John','2 John'],'3JN':['III John','3 John'],
  JUD:['Jude'],REV:['Revelation of John','Revelation'],
};

const BOOK_NAME_TO_USFM = {};
for (const [code, names] of Object.entries(USFM_TO_BOOK_NAMES)) {
  for (const n of names) BOOK_NAME_TO_USFM[n.toUpperCase()] = code;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

/** Length-preserving quote normalization (curly → straight). */
function normalizeQuotes(text) {
  return text
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'");
}

/** Broader normalization for search (may change length). */
function normalizeForSearch(text) {
  return normalizeQuotes(text)
    .replace(/\u2014|\u2015/g, '--')
    .replace(/\u2013/g, '-')
    .toLowerCase();
}

/**
 * Find all quoted regions — both double-quote AND nested single-quote — in text.
 * Double quotes use alternating open/close (unclosed last quote extends to end).
 * Single quotes are detected only as real quotation delimiters: an opening ' must
 * follow whitespace/a double-quote/start AND precede a letter; the matching close '
 * must follow a letter/punctuation AND not precede a letter — so apostrophes and
 * possessives (don't, Jesus') are not mistaken for quotes.
 * Returns [{s, e}] sorted by start, in original text coordinates
 * (normalizeQuotes is length-preserving; curly → straight for both " and ').
 */
function getQuotedRegions(text) {
  const normed = normalizeQuotes(text);
  const regions = [];

  // Double-quote regions
  let inQuote = false;
  let openIdx = -1;
  for (let i = 0; i < normed.length; i++) {
    if (normed[i] === '"') {
      if (!inQuote) { openIdx = i; inQuote = true; }
      else { regions.push({ s: openIdx, e: i + 1, q: '"' }); inQuote = false; }
    }
  }
  if (inQuote && openIdx >= 0) regions.push({ s: openIdx, e: text.length, q: '"' });

  // Nested single-quote regions
  let j = 0;
  while (j < normed.length) {
    if (normed[j] === "'") {
      const prev = j > 0 ? normed[j - 1] : ' ';
      const next = j + 1 < normed.length ? normed[j + 1] : ' ';
      const isOpen = (prev === ' ' || prev === '"' || prev === '\n' || prev === '\t' || j === 0)
        && /[A-Za-z]/.test(next);
      if (isOpen) {
        let closed = false;
        for (let k = j + 1; k < normed.length; k++) {
          if (normed[k] === "'") {
            const p = normed[k - 1];
            const n = k + 1 < normed.length ? normed[k + 1] : ' ';
            if (/[A-Za-z.,;:!?]/.test(p) && !/[A-Za-z]/.test(n)) {
              regions.push({ s: j, e: k + 1, q: "'" });
              j = k + 1; closed = true; break;
            }
          }
        }
        if (closed) continue;
      }
    }
    j++;
  }

  regions.sort((a, b) => a.s - b.s || a.e - b.e);
  return regions;
}

/** Fraction of significant 3+-letter words in text1 also present in text2. */
function wordOverlap(text1, text2) {
  const w1 = new Set((text1.match(/\b[a-zA-Z]{3,}\b/g) || []).map(w => w.toLowerCase()));
  if (w1.size === 0) return 0;
  const w2 = new Set((text2.match(/\b[a-zA-Z]{3,}\b/g) || []).map(w => w.toLowerCase()));
  let n = 0;
  for (const w of w1) if (w2.has(w)) n++;
  return n / w1.size;
}

// ── Core alignment ─────────────────────────────────────────────────────────────

function alignSpan(spanText, webVerseText, targetText) {
  const span = spanText.trim();
  if (!span || !targetText) return null;

  const nSpan = normalizeForSearch(span);
  const nTarget = normalizeForSearch(targetText);

  // Strategy 1: normalized substring
  let idx = nTarget.indexOf(nSpan);
  if (idx >= 0) return { s: idx, e: idx + nSpan.length };

  // Strategy 2: quote-region word-overlap mapping (nesting-aware).
  // Match the span to the best-overlapping WEB region, then map it to the target
  // region whose text best matches the span — picking the *tightest* region on a
  // tie. This keeps "someone quotes Jesus" spans on the inner single-quote rather
  // than ballooning to the enclosing (other-speaker) double-quote, while Jesus
  // quoting Scripture (span ⊇ wrapper words) still maps to the whole outer quote.
  {
    const webQuotes = getQuotedRegions(webVerseText);
    const tgtQuotes = getQuotedRegions(targetText);

    if (webQuotes.length > 0 && tgtQuotes.length > 0) {
      let bestWebOv = 0;
      for (const r of webQuotes) {
        const ov = wordOverlap(span, webVerseText.slice(r.s, r.e));
        if (ov > bestWebOv) bestWebOv = ov;
      }

      if (bestWebOv >= 0.35 || (webQuotes.length === 1 && bestWebOv >= 0.25)) {
        // A single-quote region is only a valid (narrowing) target when it is
        // nested inside a double-quote — i.e. another speaker is quoting Jesus
        // (John 5:11). A *top-level* single quote means Jesus is quoting within his
        // own speech (Matt 11:17 "and say, 'We played...'"), so we must NOT snap to
        // it and drop his surrounding words — let later whole-span strategies run.
        const isNested = r => tgtQuotes.some(d => d.q === '"' && d.s < r.s && d.e > r.e);
        // When WEB's span is itself a single-quoted saying, someone else is quoting
        // him and only the inner quote is his. Comparing against the enclosing
        // double quote let small shared words ("the", "and") pull the red out over
        // the other speaker (John 9:11 "The man called Jesus ... told me, 'Go...'").
        // That speaker's quote may be left open to the verse end, ending where the
        // inner one does (John 8:52, closed in 8:53).
        const isQuoted = r => tgtQuotes.some(d => d.q === '"' && d.s < r.s && d.e >= r.e);
        const innerOnly = /^['‘]/.test(span)
          && tgtQuotes.some(r => r.q === "'" && isQuoted(r)
            && wordOverlap(span, targetText.slice(r.s, r.e)) > 0);
        let bt = null, btOv = -1;
        for (const r of tgtQuotes) {
          if (r.q === "'" && !(innerOnly ? isQuoted(r) : isNested(r))) continue;
          if (innerOnly && r.q === '"') continue;
          const ov = wordOverlap(span, targetText.slice(r.s, r.e));
          const tighter = bt && Math.abs(ov - btOv) < 1e-9 && (r.e - r.s) < (bt.e - bt.s);
          if (ov > btOv + 1e-9 || tighter) { btOv = ov; bt = r; }
        }
        if (bt && btOv > 0) {
          // Guard against indirect speech: when the only match is a much-longer
          // DOUBLE-quote (likely another speaker's words, e.g. WEB John 5:12
          // renders Jesus's command as reported speech inside the crowd's
          // question), require either a tight length match or strong overlap.
          const revOv = wordOverlap(targetText.slice(bt.s, bt.e), span);
          if (bt.q === '"' && (bt.e - bt.s) > span.length * 1.5 && btOv < 0.6 && revOv < 0.5) {
            // fall through to later strategies / no match
          } else {
            return { s: bt.s, e: bt.e };
          }
        }
      }
      // NOTE: we deliberately do NOT fall back to whole-verse when target has no quotes
      // (would incorrectly include narrator text in translations like KJV)
    }
  }

  // Strategy 3: first-3 / last-3 significant-word sequence scan
  {
    const sigWords = span.match(/\b[a-zA-Z]{3,}\b/g) || [];
    if (sigWords.length >= 4) {
      const fw = sigWords.slice(0, 3).map(w => w.toLowerCase());
      const lw = sigWords.slice(-3).map(w => w.toLowerCase());
      const tgtWords = [];
      const wordRe = /\b[a-zA-Z]{3,}\b/g;
      let wm;
      while ((wm = wordRe.exec(targetText)) !== null) {
        tgtWords.push({ w: wm[0].toLowerCase(), s: wm.index, e: wm.index + wm[0].length });
      }
      let startPos = -1;
      for (let wi = 0; wi <= tgtWords.length - fw.length; wi++) {
        if (fw.every((w, k) => tgtWords[wi + k]?.w === w)) { startPos = tgtWords[wi].s; break; }
      }
      if (startPos >= 0) {
        let endPos = -1;
        for (let wi = tgtWords.length - lw.length; wi >= 0; wi--) {
          if (lw.every((w, k) => tgtWords[wi + k]?.w === w) && tgtWords[wi].s >= startPos) {
            endPos = tgtWords[wi + lw.length - 1].e; break;
          }
        }
        if (endPos > startPos) {
          while (endPos < targetText.length && /[.!?,;:"'\u201D\u2019]/.test(targetText[endPos])) endPos++;
          // Clamp start to 0 if the sequence starts close to the verse beginning
          // (handles short words like "If I" that fall below the 3-letter threshold)
          if (startPos <= 15) startPos = 0;
          return { s: startPos, e: endPos };
        }
      }
    }
  }

  // Strategy 4: whole-verse word-overlap fallback.
  // Handles edition differences like "Don't"/"Do not" or "only born"/"one and only" where
  // strategies 1-3 fail but the span clearly covers most of the verse content.
  {
    const spanWords = (span.match(/\b[a-zA-Z]{3,}\b/g) || []).map(w => w.toLowerCase());
    const spanWordSet = new Set(spanWords);
    const tgtWordList = [];
    const wordRe4 = /\b[a-zA-Z]{3,}\b/g;
    let wm4;
    while ((wm4 = wordRe4.exec(targetText)) !== null) {
      tgtWordList.push({ w: wm4[0].toLowerCase(), s: wm4.index, e: wm4.index + wm4[0].length });
    }
    if (spanWords.length > 0 && tgtWordList.length > 0) {
      const matched = spanWords.filter(w => tgtWordList.some(t => t.w === w)).length;
      const overlap = matched / spanWords.length;
      // Span must cover ≥40% of target verse words and have ≥42% word overlap
      if (overlap >= 0.42 && spanWords.length >= tgtWordList.length * 0.40) {
        let startPos = -1;
        for (const t of tgtWordList) {
          if (spanWordSet.has(t.w)) { startPos = t.s; break; }
        }
        let endPos = -1;
        for (let wi = tgtWordList.length - 1; wi >= 0; wi--) {
          if (spanWordSet.has(tgtWordList[wi].w)) { endPos = tgtWordList[wi].e; break; }
        }
        if (startPos >= 0 && endPos > startPos) {
          // Clamp start to 0 if the first matching word is close to the verse start
          // (handles short narrator prefixes like "If " or contractions like "Don't"→"Do not",
          // and edition differences like "Truly, truly, I" vs "Most certainly I" = 16 chars)
          if (startPos <= 20) startPos = 0;
          // Extend end past trailing punctuation
          while (endPos < targetText.length && /[.!?,;:"'\u201D\u2019]/.test(targetText[endPos])) endPos++;
          // Clamp to verse end if close
          if (targetText.length - endPos <= 10) endPos = targetText.length;
          return { s: startPos, e: endPos };
        }
      }
    }
  }

  // Strategy 5: short-span word scan.
  // Strategy 3 requires ≥4 significant words; short utterances like "Follow me",
  // "Come", "Peace be with you" fall through. Scan for any 1-2 word match and
  // snap to the nearest quote boundary.
  {
    const sigWords = (span.match(/\b[a-zA-Z]{2,}\b/g) || []).map(w => w.toLowerCase());
    if (sigWords.length >= 1 && sigWords.length <= 5) {
      const nTgt = normalizeForSearch(targetText);
      const nSp = normalizeForSearch(span);
      // Try matching the first sig word in the target, then extend to the last
      const wordRe5 = /\b[a-zA-Z]{2,}\b/g;
      const tgtWords5 = [];
      let wm5;
      while ((wm5 = wordRe5.exec(nTgt)) !== null) {
        tgtWords5.push({ w: wm5[0], s: wm5.index, e: wm5.index + wm5[0].length });
      }
      const first = sigWords[0];
      const last = sigWords[sigWords.length - 1];
      let startPos = -1, endPos = -1;
      for (const t of tgtWords5) { if (t.w === first) { startPos = t.s; break; } }
      for (let wi = tgtWords5.length - 1; wi >= 0; wi--) {
        if (tgtWords5[wi].w === last && tgtWords5[wi].s >= startPos) { endPos = tgtWords5[wi].e; break; }
      }
      if (startPos >= 0 && endPos >= startPos) {
        // Only accept if match is plausibly short relative to the verse
        if (endPos - startPos <= span.length * 3 + 20) {
          while (endPos < targetText.length && /[.!?,;:"'\u201D\u2019]/.test(targetText[endPos])) endPos++;
          if (startPos <= 20) startPos = 0;
          return { s: startPos, e: endPos };
        }
      }
    }
  }

  // Strategy 6: whole-verse propagation via target quote regions.
  // When the USFX span covers ≥75% of the WEB verse text (Jesus speaks nearly
  // the whole verse), the equivalent target verse must also be nearly all Jesus.
  // Trust the target's own quote marks to find the speech region; if the target
  // has no quotes, the whole verse is Jesus' speech.
  {
    const webLen = webVerseText.replace(/\s+/g, ' ').trim().length;
    const spanLen = span.length;
    if (webLen > 0 && spanLen / webLen >= 0.75) {
      const tgtQuotes6 = getQuotedRegions(targetText);
      if (tgtQuotes6.length > 0) {
        // Union of all quote regions (regions may be nested, so take min/max).
        const s6 = Math.min(...tgtQuotes6.map(r => r.s));
        const e6 = Math.max(...tgtQuotes6.map(r => r.e));
        return { s: s6, e: e6 };
      } else {
        // No quotes — whole verse is Jesus' speech
        return { s: 0, e: targetText.length };
      }
    }
  }

  return null;
}

/**
 * Snap an aligned span to a quote boundary (nesting-aware).
 * English speech quotes enclose the whole utterance, so a span that lands inside a
 * quote should fill it — but only the *tightest* enclosing quote. When Jesus's
 * words are nested inside another speaker's quote, this keeps the red span on the
 * inner single-quote instead of expanding out to the other speaker's double-quote.
 *  - If a region fully contains the span, snap to the smallest such region.
 *  - Otherwise (partial alignment), expand to the smallest region it overlaps.
 */
function snapToQuotes(result, targetText) {
  if (!result) return null;
  const regions = getQuotedRegions(targetText);
  if (regions.length === 0) return result;

  // Smallest region that fully contains the span.
  let inner = null;
  for (const r of regions) {
    if (result.s >= r.s && result.e <= r.e) {
      if (!inner || (r.e - r.s) < (inner.e - inner.s)) inner = r;
    }
  }
  if (inner) return { s: inner.s, e: inner.e };

  // No full containment: expand to the smallest region the span overlaps.
  let overlap = null;
  for (const r of regions) {
    if (result.s < r.e && result.e > r.s) {
      if (!overlap || (r.e - r.s) < (overlap.e - overlap.s)) overlap = r;
    }
  }
  if (overlap) return { s: Math.min(result.s, overlap.s), e: Math.max(result.e, overlap.e) };
  return result;
}

/**
 * Is a ‘ quotation open at `to`, counting from `from`? A ’ closes one only
 * when no letter follows, so "don’t" and "God’s" are not taken for closes.
 */
function singleQuoteOpen(text, from, to) {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (text[i] === '‘') depth++;
    else if (text[i] === '’' && depth > 0 && !/[A-Za-z]/.test(text[i + 1] || '')) depth--;
  }
  return depth > 0;
}

/**
 * Someone retelling what he said, inside a speech opened in an earlier verse
 * (Peter in Acts 11, Paul in Acts 20, 22 and 26). That speaker's “ is still open
 * here, so the quote scan would paint the whole verse when only the inner ‘...’
 * is his. WEB gives it away: its span starts partway through the verse, on a ‘.
 * His own speech never does, even where it opens on a quotation (Matt 22:44
 * starts the verse), and a verse that carries his words on from a ‘ in the verse
 * before starts with them (Acts 26:16).
 *
 * Returns the ‘...’ parts his words fall in, or null when this isn't that case.
 * A ‘ left open at the verse end runs on into the next verse (Acts 26:15).
 */
function retoldSayings(text, wjHere) {
  const first = wjHere[0];
  if (!first || first.usfxS === 0 || !/^\s*‘/.test(first.text)) return null;

  const regions = [];
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '‘' && open < 0) open = i;
    else if (text[i] === '’' && open >= 0 && !/[A-Za-z]/.test(text[i + 1] || '')) {
      regions.push({ s: open, e: i + 1 });
      open = -1;
    }
  }
  if (open >= 0) regions.push({ s: open, e: text.length });

  // The other ‘...’ in the verse is the one retelling it (Acts 22:8 "I answered,
  // ‘Who are you, Lord?’ He said to me, ‘I am Jesus...’"), so match by words.
  const picked = new Set();
  for (const span of wjHere) {
    let best = null, bestOv = 0;
    for (const r of regions) {
      const ov = wordOverlap(span.text, text.slice(r.s, r.e));
      if (ov > bestOv) { bestOv = ov; best = r; }
    }
    if (best) picked.add(best);
  }
  return picked.size > 0 ? [...picked].sort((a, b) => a.s - b.s) : null;
}

/**
 * Post-processing pass using curly double-quote tracking across verse
 * boundaries. BSB and NET consistently wrap Jesus' speech in \u201C...\u201D
 * regardless of how many verses it spans — those quotes are the ground truth.
 *
 * Algorithm: scan all verses in each chapter in order, maintaining a
 * `quoteOpen` flag. When \u201C opens, speech starts there. When \u201D
 * closes, speech ends there. Verses in between (even if the speech spans
 * v11 to v21) are fully red. Overrides per-verse word-match results.
 */
function refineWithCrossVerseQuotes(transOut, getter) {
  // Group all Jesus keys by book+chapter
  const chapters = new Map();
  for (const key of Object.keys(wjSpans)) {
    const [book, ch] = key.split(':');
    const chKey = `${book}:${ch}`;
    if (!chapters.has(chKey)) chapters.set(chKey, new Set());
    chapters.get(chKey).add(+key.split(':')[2]);
  }

  let refined = 0;

  for (const [chKey, jesusVerseSet] of chapters) {
    const [book, ch] = chKey.split(':');
    const maxV = Math.max(...jesusVerseSet);

    // Collect clean text for all verses 1..maxV+5 (buffer to catch trailing close quote)
    const verseTexts = new Map();
    for (let v = 1; v <= maxV + 5; v++) {
      const stored = getter(`${book}:${ch}:${v}`);
      if (!stored) continue;
      verseTexts.set(v, stripHtml(stripFootnotes(stored)));
    }

    // quoteOpen: are we inside a \u201C...\u201D region as we enter this verse?
    let quoteOpen = false;
    // How many \u201C...\u201D quotations are open *inside* that region. NET quotes
    // a quotation within a quotation within his speech in double marks again
    // (Mark 12:36 \u2018The Lord said to my lord, \u201CSit at my right hand\u2026\u201D\u2019), and
    // taking that inner \u201D as the end of his speech left 12:37 looking like
    // narration, so a word match ran it on into "the large crowd was listening".
    let nested = 0;

    for (let v = 1; v <= maxV + 5; v++) {
      const text = verseTexts.get(v);
      if (!text) continue;
      const key = `${book}:${ch}:${v}`;
      const isJesus = jesusVerseSet.has(v);

      // Capture quote state at verse entry (before scanning) so we know if
      // this verse is a cross-verse continuation (quoteOpenAtStart=true) vs
      // a fresh verse that may have multiple speakers (quoteOpenAtStart=false).
      const quoteOpenAtStart = quoteOpen;

      // Scan ALL \u201C/\u201D pairs in order — trust the quotes completely.
      // This handles BSB's style of "first part," said Jesus, "continued speech..."
      // where a close+open pair in the same verse carries the speech forward.
      const spans = [];
      let pos = 0;
      let spanStart = quoteOpen ? 0 : -1;  // if entering mid-speech, verse starts red

      while (pos <= text.length) {
        const nextOpen  = text.indexOf('\u201C', pos);
        const nextClose = text.indexOf('\u201D', pos);

        if (!quoteOpen) {
          if (nextOpen < 0) break;  // no more openings — done with this verse
          // Skip a stray close that appears before the next open
          if (nextClose >= 0 && nextClose < nextOpen) { pos = nextClose + 1; continue; }
          // Open found
          quoteOpen = true;
          spanStart = nextOpen;
          pos = nextOpen + 1;
        } else {
          // Inside a quoted region. A “ here usually reopens the speech at a
          // new paragraph and is ignored, but after a ‘ that is still open it
          // starts a quotation inside the quotation.
          if (nextOpen >= 0 && (nextClose < 0 || nextOpen < nextClose)
              && singleQuoteOpen(text, Math.max(spanStart, 0), nextOpen)) {
            nested++;
            pos = nextOpen + 1;
            continue;
          }
          if (nextClose >= 0 && nested > 0) {
            nested--;
            pos = nextClose + 1;
            continue;
          }
          if (nextClose < 0) {
            // No close in this verse — speech continues into next verse
            spans.push({ s: spanStart, e: text.length });
            break;  // quoteOpen stays true
          }
          // Close found — record this span
          spans.push({ s: spanStart, e: nextClose + 1 });
          quoteOpen = false;
          spanStart = -1;
          pos = nextClose + 1;
          // Loop continues — may find another \u201C after "said Jesus," etc.
        }
      }

      // A hand fix is final; the scan would narrow Rev 3:17 back to its quote marks.
      if (SOURCE_FIXES.net[key]) continue;

      if (spans.length > 0 && isJesus) {
        // Override rules (prevent multi-speaker verses being over-highlighted):
        // 1. Always override when entering mid-speech (cross-verse continuation).
        // 2. Always override when no alignment exists yet.
        // 3. Also override when quote-scan result is strictly WITHIN the existing
        //    span (narrower) — this corrects over-wide initial alignments like
        //    NET Luke 23:46 where the initial pass overshoots by 7 chars.
        //    We do NOT override when scan result is wider (that was the Luke 23:3
        //    multi-speaker bug where Pilate's question got highlighted).
        const existing = transOut[key];
        const retold = quoteOpenAtStart ? retoldSayings(text, wjSpans[key] || []) : null;
        if (retold) {
          transOut[key] = retold;
          refined++;
        } else if (quoteOpenAtStart) {
          // The continuation span is trusted, but later quotes in the verse may be
          // a reply from someone else (NET Matt 13:51 "They replied, 'Yes.'",
          // John 8:41 "We were not born...") — keep those only where they share
          // words with his <wj> text and the per-verse alignment agrees.
          const wjText = (wjSpans[key] || []).map(sp => sp.text).join(' ');
          const later = spans.slice(1).filter(sp =>
            (!existing || existing.some(ex => sp.s < ex.e && sp.e > ex.s)) &&
            wordOverlap(text.slice(sp.s, sp.e), wjText) >= 0.35);
          transOut[key] = [spans[0], ...later];
          refined++;
        } else if (!existing) {
          transOut[key] = spans;
          refined++;
        } else {
          const eS = existing.reduce((a, sp) => Math.min(a, sp.s), Infinity);
          const eE = existing.reduce((a, sp) => Math.max(a, sp.e), -Infinity);
          const sS = spans.reduce((a, sp) => Math.min(a, sp.s), Infinity);
          const sE = spans.reduce((a, sp) => Math.max(a, sp.e), -Infinity);
          if (sS >= eS && sE <= eE) {
            transOut[key] = spans;
            refined++;
          } else {
            // Jesus's span opens a quote that is never closed in this verse, so
            // everything after it is still his speech — the word match just fell
            // short (Rev 2:1 "lamp stands"/"lampstands", Rev 3:1 reworded letters).
            const lastScan = spans[spans.length - 1];
            const lastEx = existing[existing.length - 1];
            if (quoteOpen && lastScan.s === lastEx.s && lastScan.e > lastEx.e) {
              transOut[key] = [...existing.slice(0, -1), { s: lastEx.s, e: lastScan.e }];
              refined++;
            }
          }
        }
      }

      // No-quote fallback: verse has no quotes at all (neither open nor mid-speech),
      // but USFX says Jesus speaks ≥90% of the equivalent WEB verse.
      // Handles translations that render Jesus's speech as narrator prose (e.g. NET John 3:16-21).
      if (spans.length === 0 && !quoteOpen && isJesus && wjSpans[key]) {
        const totalSpanChars = wjSpans[key].reduce((sum, sp) => sum + sp.text.trim().length, 0);
        const webLen = (webByKey[key] || '').replace(/\s+/g, ' ').trim().length;
        if (webLen > 0 && totalSpanChars / webLen >= 0.90) {
          transOut[key] = [{ s: 0, e: text.length }];
          refined++;
        }
      }
    }
  }

  console.log(`   Quote-refined: ${refined} verses`);
}

// ── Load source data ──────────────────────────────────────────────────────────

console.log('📖 Loading WEB.json...');
const webJson = JSON.parse(readFileSync(WEB_JSON_PATH, 'utf8'));
const webByKey = {};
for (const book of webJson.books) {
  const usfm = BOOK_NAME_TO_USFM[book.name.toUpperCase()];
  if (!usfm) continue;
  for (const ch of book.chapters) {
    for (const v of ch.verses) webByKey[`${usfm}:${ch.chapter}:${v.verse}`] = v.text;
  }
}
console.log(`   ${Object.keys(webByKey).length} WEB verses`);

console.log('📖 Loading wj-spans-web.json...');
if (!existsSync(WJ_SPANS_PATH)) { console.error('❌ Run extract-wj-spans.mjs first.'); process.exit(1); }
const wjSpans = JSON.parse(readFileSync(WJ_SPANS_PATH, 'utf8'));
console.log(`   ${Object.keys(wjSpans).length} verses with <wj> spans`);

console.log('📖 Loading wj-spans-kjv.json...');
if (!existsSync(KJV_WJ_SPANS_PATH)) { console.error('❌ Run extract-wj-spans-kjv.mjs first.'); process.exit(1); }
const kjvWjSpans = JSON.parse(readFileSync(KJV_WJ_SPANS_PATH, 'utf8'));
console.log(`   ${Object.keys(kjvWjSpans).length} verses with KJV <wj> spans`);

console.log('📖 Loading wj-spans-bsb.json...');
if (!existsSync(BSB_WJ_SPANS_PATH)) { console.error('❌ Run extract-wj-spans-bsb.mjs first.'); process.exit(1); }
const bsbWjSpans = JSON.parse(readFileSync(BSB_WJ_SPANS_PATH, 'utf8'));
console.log(`   ${Object.keys(bsbWjSpans).length} verses with BSB \\wj spans`);

// ── Verse text getters ────────────────────────────────────────────────────────

// Every translation is measured against its own pack — the text the reader
// actually draws. WEB.json and KJVPCE.json are other editions (WEB.json an
// older revision, KJVPCE single-spaced where the pack is not), so offsets
// taken from them landed a few letters off in the app, or on the wrong words.
function makeVerseGetter(packFile) {
  const dbPath = join(PACKS_DIR, packFile);
  if (!existsSync(dbPath)) { console.warn(`   ⚠️  Not found: ${packFile}`); return null; }
  const db = new Database(dbPath, { readonly: true });
  const cache = new Map();
  return key => {
    if (cache.has(key)) return cache.get(key);
    const [usfm, ch, v] = key.split(':');
    for (const bk of (USFM_TO_BOOK_NAMES[usfm] || [])) {
      const row = db.prepare('SELECT text FROM verses WHERE book=? AND chapter=? AND verse=?').get(bk, +ch, +v);
      if (row) { cache.set(key, row.text); return row.text; }
    }
    cache.set(key, null); return null;
  };
}

// ── Source corrections ────────────────────────────────────────────────────────

/**
 * Verses where a source marks the wrong words as his, or misses his. Each entry
 * replaces that verse's spans with the words he actually says; [] means none of
 * the verse is his. Found by comparing how much of each verse is red against WEB
 * and BSB.
 *
 * Revelation, read through in all four on 2027-01-01:
 *   1:8      "the Lord God ... the Almighty" is the Father, whom 1:4-5 names
 *            apart from Jesus with the same "who is and who was".
 *   4:1      the trumpet voice of 1:10-11, which is red there.
 *   21:5-8   he who sits on the throne is the Father, apart from the Lamb.
 *   22:14-15 his in WEB, whose quote runs from 12 to 16; not in NET, which
 *            closes it after 13 and opens it again at 16.
 */
const SOURCE_FIXES = {
  web: {
    'REV:1:8': [],
    'REV:4:1': [{ text: '“Come up here, and I will show you the things which must happen after this.”' }],
    'REV:21:5': [],
    'REV:21:6': [],
    'REV:21:7': [],
    'REV:21:8': [],
  },
  bsb: {
    // The BSB source has no \wj on these four, though the same speech has it from 14:6 on.
    'JHN:14:1': [{ text: '“Do not let your hearts be troubled. You believe in God; believe in Me as well.' }],
    'JHN:14:2': [{ text: 'In My Father’s house are many rooms. If it were not so, would I have told you that I am going there to prepare a place for you?' }],
    'JHN:14:3': [{ text: 'And if I go and prepare a place for you, I will come back and welcome you into My presence, so that you also may be where I am.' }],
    'JHN:14:4': [{ text: 'You know the way to the place where I am going.”' }],
  },
  kjv: {
    // eBible's KJV keeps <wj> open through "And the common people heard him gladly."
    'MRK:12:37': [{ text: 'David therefore himself calleth him Lord; and whence is he then his son?' }],
    'REV:1:8': [],
    'REV:4:1': [{ text: 'Come up hither, and I will shew thee things which must be hereafter.' }],
    // eBible's KJV has no <wj> on this verse at all.
    'REV:16:15': [{ text: 'Behold, I come as a thief. Blessed is he that watcheth, and keepeth his garments, lest he walk naked, and they see his shame.' }],
  },
  net: {
    // WEB reports this as indirect speech ("he asked him if he saw anything"),
    // so NET had no WEB span to borrow for its direct question.
    'MRK:8:23': [{ text: '“Do you see anything?”' }],
    // WEB has one unbroken saying where NET splits it around "said Jesus", so
    // only NET's second part matched and the opening words stayed black.
    'MAT:16:6': [{ text: '“Watch out,”' }, { text: '“beware of the yeast of the Pharisees and Sadducees.”' }],
    'MRK:14:62': [{ text: '“I am,”' }, { text: '“and you will see the Son of Man sitting at the right hand of the Power and coming with the clouds of heaven.”' }],
    'MAT:17:7': [{ text: '“Get up,”' }, { text: '“Do not be afraid.”' }],
    // A span snapped to NET's quotation marks stops at the first inner one: the
    // nested “ in 26:18, the closing ” after "need nothing," in Rev 3:17, the
    // one after "deep secrets of Satan" in Rev 2:24.
    'MAT:26:18': [{ text: '“Go into the city to a certain man and tell him, ‘The Teacher says, “My time is near. I will observe the Passover with my disciples at your house.”’”' }],
    'REV:2:24': [{ text: 'But to the rest of you in Thyatira, all who do not hold to this teaching (who have not learned the so-called “deep secrets of Satan”), to you I say: I do not put any additional burden on you.' }],
    'REV:3:17': [{ text: 'Because you say, “I am rich and have acquired great wealth, and need nothing,” but do not realize that you are wretched, pitiful, poor, blind, and naked,' }],
    // A reply between his sayings went red with them: "The first." in 21:31,
    // Peter's "Yes, Lord" in John 21.
    'MAT:21:31': [{ text: 'Which of the two did his father’s will?”' }, { text: '“I tell you the truth, tax collectors and prostitutes will go ahead of you into the kingdom of God!' }],
    'JHN:21:15': [{ text: '“Simon, son of John, do you love me more than these do?”' }, { text: '“Feed my lambs.”' }],
    'JHN:21:16': [{ text: '“Simon, son of John, do you love me?”' }, { text: '“Shepherd my sheep.”' }],
    'JHN:21:17': [{ text: '“Simon, son of John, do you love me?”' }, { text: '“Do you love me?”' }, { text: '“Feed my sheep.' }],
    // NET's text doesn't have the words WEB gives him here, so what matched WEB's
    // span was narration.
    'LUK:9:55': [],
    'LUK:9:56': [],
    'REV:1:8': [],
    'REV:4:1': [{ text: '“Come up here so that I can show you what must happen after these things.”' }],
    'REV:21:5': [],
    'REV:21:6': [],
    'REV:21:7': [],
    'REV:21:8': [],
    'REV:22:14': [],
    'REV:22:15': [],
  },
};

// ── Run alignment ─────────────────────────────────────────────────────────────

const translations = [
  { id: 'web', getter: makeVerseGetter('web.sqlite') },
  { id: 'bsb', getter: makeVerseGetter('bsb.sqlite') },
  { id: 'kjv', getter: makeVerseGetter('kjv.sqlite') },
  { id: 'net', getter: makeVerseGetter('net.sqlite') },
];

const output = {};

for (const { id, getter } of translations) {
  if (!getter) { output[id] = {}; continue; }
  console.log(`\n🔗 Aligning ${id.toUpperCase()}...`);
  const transOut = {};
  let aligned = 0, skipped = 0;

  const sourceSpans = (id === 'kjv') ? kjvWjSpans : (id === 'bsb') ? bsbWjSpans : wjSpans;
  // A fix can name a verse the source never marked, so walk those too.
  const keys = new Set([...Object.keys(sourceSpans), ...Object.keys(SOURCE_FIXES[id] ?? {})]);
  for (const key of keys) {
    const handFix = SOURCE_FIXES[id]?.[key];
    const spanDefs = handFix ?? sourceSpans[key];
    // NET has no <wj> markup of its own; it borrows WEB's spans.
    const ownSpans = id !== 'net';
    const webText = webByKey[key];
    if (!ownSpans && !webText) continue;
    const storedText = getter(key);
    if (!storedText) continue;
    const cleanText = stripHtml(stripFootnotes(storedText));
    const refText = ownSpans ? cleanText : webText;

    const results = [];
    let from = 0;
    for (const spanDef of spanDefs) {
      // A hand fix is typed from the pack, so it is word for word too. Snapping one
      // to the quote marks goes wrong when the verse opens on a ” from the verse
      // before (Matt 21:31), since the marks then pair up the wrong way round.
      const exact = ownSpans || handFix ? locateVerbatim(spanDef.text, cleanText, from) : null;
      if (exact) from = exact.e;
      const r = exact ?? snapToQuotes(alignSpan(spanDef.text, refText, cleanText), cleanText);
      if (r && r.e > r.s) { results.push(r); aligned++; } else skipped++;
    }

    if (results.length > 0) {
      results.sort((a, b) => a.s - b.s);
      const merged = [{ ...results[0] }];
      for (let i = 1; i < results.length; i++) {
        const prev = merged[merged.length - 1];
        if (results[i].s <= prev.e + 3) prev.e = Math.max(prev.e, results[i].e);
        else merged.push({ ...results[i] });
      }
      transOut[key] = merged;
    }
  }

  // For NET, do a cross-verse quote-tracking pass to catch multi-verse speeches.
  // BSB now uses its own native \wj spans (wj-spans-bsb.json) which already
  // correctly identify only Jesus's speech — no cross-verse override needed.
  if (id === 'net') {
    refineWithCrossVerseQuotes(transOut, getter);
  }

  output[id] = transOut;
  const totalSource = Object.keys(sourceSpans).length;
  const pct = ((Object.keys(transOut).length / totalSource) * 100).toFixed(1);
  console.log(`   Covered: ${Object.keys(transOut).length}/${totalSource} (${pct}%)`);  
  console.log(`   Aligned: ${aligned}, skipped: ${skipped}`);
}

// ── Verification samples ──────────────────────────────────────────────────────

console.log('\n🔬 Verification:');
const verifyKeys = ['MAT:5:3', 'JHN:3:5', 'JHN:3:11', 'JHN:3:16', 'JHN:14:6', 'REV:4:1', 'ACT:9:4'];
for (const key of verifyKeys) {
  console.log(`\n  ${key}:`);
  for (const { id, getter } of translations) {
    if (!getter) continue;
    const spans = output[id]?.[key];
    const stored = getter(key) || '';
    const clean = stripHtml(stripFootnotes(stored));
    if (!spans) { console.log(`    ${id}: (no alignment)`); continue; }
    for (const { s, e } of spans) {
      const ex = clean.slice(s, e);
      console.log(`    ${id}[${s},${e}]: "${ex.slice(0, 90)}${ex.length > 90 ? '...' : ''}"`);
    }
  }
}

// ── Write output ─────────────────────────────────────────────────────────────

writeFileSync(OUT_PATH, JSON.stringify(output));
const sizeKB = (Buffer.byteLength(JSON.stringify(output)) / 1024).toFixed(1);
console.log(`\n✅ Written: ${OUT_PATH}  (${sizeKB} KB)`);

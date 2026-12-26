/**
 * Read Aloud engine.
 *
 * Owns the reading position, the text, the rendered speech, and the audio
 * element — and deliberately knows nothing about what is drawn on screen. Read
 * Aloud used to live inside each rendered chapter's control bar, so a chapter
 * could only be read while it happened to be visible. Nothing here depends on
 * components.
 *
 * **Playback is continuous.** Verses are generated one at a time as before, then
 * stitched — with their pauses as real silence — into segments of roughly a
 * minute and a half, and the player is handed those. This matters far more than
 * it sounds: audio is played by the browser's media engine, but *JavaScript* is
 * what gets throttled once the screen goes off. Handing over one verse at a time
 * meant JS had to wake every few seconds to keep going, and every new `src`
 * unloaded the current media and rebuilt the phone's media session from scratch.
 * Segments cut those wakeups by roughly twenty times, and let the media session
 * live for minutes instead of seconds.
 *
 * **It waits before it starts, so it doesn't stop once it has.** The first word
 * is held until the audio banked is enough for the rest to be made in time, at
 * the speed this phone makes it and the speed it is played (forecast.ts).
 *
 * **Generating is governed.** Kokoro runs on the graphics chip, which is the same
 * chip the browser draws with, so generating flat out until the buffer was full
 * meant long stretches where scrolling and speech fought over one piece of
 * hardware — smooth with the screen off, stuttering the moment it was touched.
 * Work is now paced against how fast audio is actually being consumed, and both
 * the cushion and the segment length follow whether the screen is on. See the
 * governor section below.
 */

import { get, writable, derived } from 'svelte/store';
import { IndexedDBTextStore } from '../adapters';
import { HeadingsStore } from '../../adapters/HeadingsStore';
import { extractSpeechText, extractHeading } from '../verseRendering';
import { nextChapterOf, spokenBookName } from '../bibleData';
import type { SpokenParagraph } from './speechText';
import { getTtsSettings } from '../../adapters/settings';
import {
  synthesizeSpeech,
  getSharedTtsAudio,
  unlockTtsAudio,
  isVoiceInstalled,
  greekSpeechRoute,
  getVoiceInfo,
  voiceUsesGraphicsChip,
  kokoroBackend,
} from '../../adapters/tts';
import { getMorphologyForChapter } from '../../adapters/db';
import { originalSpeechText, canSpeakOriginal } from './originalText';
import { originalLanguageOf } from '../translationKind';

const isGreekTranslation = (id: string) => originalLanguageOf(id) === 'greek';
import { continuousPlay, ttsCurrentVerse } from '../../stores/audioStore';
import { showNotice } from '../../stores/noticeStore';
// One-way dependency on purpose: the timer knows nothing about the engine, so
// the engine listens to it. The reverse would be a circular import.
import { stopAtChapterEnd, sleepStopNonce, cancelSleepTimer } from './sleepTimer';
import { readWav, silencePcm, joinPcm, pcmSeconds } from './stitchAudio';
import { readSavedOpening, writeSavedOpening, type SavedOpening } from './savedOpening';
import { makingBeforeStart, MAKING_MARGIN, type PieceAhead } from './forecast';

// ── tuning dials ────────────────────────────────────────────────────────────

/**
 * Target length of a stitched segment, and how much audio is kept ahead of the
 * play position. Both follow the screen, because the two things they protect
 * against happen in opposite conditions.
 *
 * With the screen ON, the danger is stutter: Kokoro runs on the graphics chip,
 * which is the same chip the browser draws with, so generating and scrolling
 * fight. A small cushion means less generating.
 *
 * With the screen OFF, the danger is a gap: JavaScript gets throttled, so we may
 * not get to run often enough to keep up. A deep cushion and long segments mean
 * fewer wakeups needed. Nothing is being drawn, so the generating is free.
 *
 * Segment length has to move WITH the cushion, not stay long. `starving()` below
 * treats "one segment or fewer queued" as an emergency and cuts segments short —
 * with a 45s cushion and 90s segments that would be true permanently, so every
 * segment would come out short and the whole stitching design would be undone.
 */
const SEGMENT_SECONDS_VISIBLE = 30;
const SEGMENT_SECONDS_HIDDEN = 90;

/**
 * The least audio banked before the first word with a natural voice.
 *
 * How long to wait is worked out from this phone's own speed (makingLeft). This
 * is on top of it, for the screen: those voices share the graphics chip with
 * it, and starting on less means the first half minute of reading is spent
 * catching up flat out, which is when scrolling and windows stuttered.
 */
const HEAD_START_SECONDS = 20;

/**
 * The longest an alarm waits for its first word. Everything else waits as long
 * as it takes; an alarm has to speak.
 */
const ALARM_MAX_WAIT_MS = 6000;

/** Audio kept ahead of the play position. See the note on segment length above. */
const BUFFER_AHEAD_VISIBLE = 45;
const BUFFER_AHEAD_HIDDEN = 150;
const BUFFER_MAX_BYTES = 24 * 1024 * 1024;
/**
 * The same limit where the voice is slower than playback and a long reading
 * needs a deep bank to get through without stopping. About 40 minutes.
 */
const BANK_MAX_BYTES = 120 * 1024 * 1024;

/**
 * Below this much banked audio the governor stops holding back and generates at
 * full power, whatever else is going on. Running dry is worse than a dropped
 * frame, always — this is the line that is never crossed for the sake of
 * smoothness.
 */
const BUFFER_FLOOR_SECONDS = 20;

/**
 * How much faster than playback to generate.
 *
 * The engine is not short of power — Kokoro makes roughly 1.65 seconds of audio
 * per second and playback only consumes 1.0 — so running flat out until the
 * buffer is full just means saturating the graphics chip in long blocks. Pacing
 * to a small multiple of what is actually being consumed does the same total
 * work, spread out, and the gaps between pieces are what let the screen redraw.
 *
 * Two speeds: cruise once the cushion is healthy, catch up while it is thin.
 */
const CRUISE_MARGIN = 1.15;
const CATCH_UP_MARGIN = 1.6;

/**
 * Never rest longer than this in one go. A typical verse wants one to three
 * seconds, so this is set above that — capping lower would quietly generate
 * faster than the target and give back the smoothness we are paying for. A stop
 * or a seek is still immediate: the audio element is paused synchronously and
 * the generation check after the rest abandons the stale work.
 */
const MAX_REST_MS = 3000;

/** Silence around an automatic chapter announcement, in seconds. */
const GAP_BEFORE = 3;
const GAP_MID = 1;    // between "The book of Mark" and "Chapter 1"
const GAP_AFTER = 2;

/** Silence around a section heading read in the middle of a chapter, in seconds. */
const HEADING_GAP_BEFORE = 1;
const HEADING_GAP_AFTER = 0.5;

/** Silence between paragraphs of plain text, in seconds. */
const PARAGRAPH_GAP = 0.7;

/** The same after a title: long enough to hear it as one. */
const TITLE_GAP = 1.2;

/**
 * Longest piece of plain text handed to the voice in one go. Piper does not
 * break long input up on its own.
 *
 * Sentences are joined only up to JOIN_CHARS. A piece can't be interrupted once
 * the voice has it, so a long one holds the graphics chip, and the screen with
 * it, for its whole length. One long sentence still goes in whole, since cutting
 * it changes how it is said.
 */
const MAX_CHUNK_CHARS = 300;
const JOIN_CHARS = 180;

/**
 * The first few pieces are shorter still: about a sentence each, so the voice's
 * speed is known sooner and the progress shown while loading moves.
 */
const OPENING_PIECES = 4;
const OPENING_JOIN = 60;
const OPENING_CHARS = 200;

/** Fallback pace before any real audio has been measured (seconds per character). */
const DEFAULT_SECONDS_PER_CHAR = 0.067;

export type ReadingState =
  | 'idle'
  | 'starting'
  | 'playing'
  | 'paused'
  | 'voice-needed'
  | 'downloading'
  | 'error';

/**
 * How a chapter introduces itself.
 *
 * `book` and `chapter` are automatic handoffs: the previous chapter has just
 * finished, so they take a long pause first. `opening` is a start you asked for
 * — same words, no silence in front, because the wait for the first audio was
 * the pause. `none` is left for a start that should say nothing at all.
 */
type AnnounceMode = 'none' | 'chapter' | 'book' | 'opening';

/** Part of a chapter: from `startVerse`, to `endVerse` or the chapter's end. */
export interface VerseRange {
  startVerse: number;
  endVerse: number | null;
}

/** One stop on a playlist — a whole chapter, or a range within one. */
export interface Passage {
  book: string;
  chapter: number;
  startVerse?: number;
  /** null or undefined both mean to the end of the chapter. */
  endVerse?: number | null;
}

/**
 * One piece of plain text to read — a commentary chapter, a devotional. Its
 * paragraphs are read in order, with no verse numbers and nothing lit on the
 * page.
 */
export interface TextPassage {
  /** Short, for the player and the lock screen: "Spurgeon · John 3". */
  title: string;
  paragraphs: SpokenParagraph[];
}

/**
 * Which kind of reading is going on. The reader, its top-bar controls and the
 * session restore act only on 'bible'; plain text has the floating player.
 */
export type ReadingSource = { kind: 'bible' } | { kind: 'text'; title: string };

/**
 * One thing to speak: a verse of scripture, a section heading, a spoken
 * chapter announcement, or a piece of a paragraph of plain text.
 */
interface Utterance {
  kind: 'verse' | 'heading' | 'announce' | 'paragraph';
  text: string;
  book: string;
  chapter: number;
  /**
   * Null for anything that is not verse text. A heading is spoken on its own
   * rather than glued to the front of its verse, so the verse's highlight and
   * glow start when the verse itself does.
   */
  verse: number | null;
  /** The verse a heading sits above, so the counter does not drop to zero. */
  headingFor?: number;
  /**
   * Plain text only: which paragraph this piece belongs to, counted across the
   * whole run. A long paragraph is spoken in several pieces that share one
   * number, so skipping moves a paragraph at a time, not a sentence.
   */
  paragraph?: number;
  /** Plain text only: the title of its passage, for the player. */
  title?: string;
  /**
   * Which passage of the playlist this belongs to.
   *
   * A gospel-harmony day can cover one event in two passages out of the same
   * chapter, so book-and-chapter is not a unique key any more. Progress, the
   * length estimate and the verse list all key off this instead, or the two
   * would blur into one.
   */
  passageIndex: number;
  /** Silence to hold before speaking this, in seconds — rendered as real samples. */
  gapBefore: number;
  pcm?: Uint8Array;
  seconds?: number;
  /** Seconds from the start of its chapter, for chapter-wide progress. */
  chapterOffset?: number;
  /**
   * Voice and pronunciation for this line specifically. Unset means the
   * session's own voice — only Greek and bilingual reading set them, so English
   * chapters behave exactly as before.
   */
  voiceId?: string;
  espeakVoice?: string;
  substitutions?: Record<string, string>;
  /** Measured from the rendered clip; clips of different rates cannot be stitched together. */
  sampleRate?: number;
}

interface Mark {
  utterance: Utterance;
  /** Where this utterance starts within its segment. */
  startSeconds: number;
}

interface Segment {
  blob: Blob;
  seconds: number;
  bytes: number;
  marks: Mark[];
}

export interface ReadingPosition {
  translation: string;
  book: string;
  chapter: number;
  verse: number | null;
  /**
   * Which passage of the run this is — 0 for the chapter you pressed play on,
   * then one per chapter or plan passage after it. The plan ticker watches this
   * rather than book and chapter, because a harmony day can read the same
   * chapter twice and those are two passages, not one.
   */
  passageIndex: number;
}

// ── public state ────────────────────────────────────────────────────────────

export const readingState = writable<ReadingState>('idle');

export const readingSource = writable<ReadingSource>({ kind: 'bible' });
export const readingError = writable<string>('');

export const readingPosition = writable<ReadingPosition | null>(null);

/** Verse numbers of the chapter being read, for the jump dropdown. */
export const readingVerseList = writable<number[]>([]);

/**
 * Where the verse being spoken sits inside the segment currently playing.
 *
 * The read-along glow needs this. It paces itself off the audio clock, and when
 * the element held exactly one verse it could simply divide by the element's own
 * duration. Segments hold many verses, so the verse's own start and length have
 * to be handed over or the glow crawls across the whole segment's worth of time.
 */
export const currentVerseWindow = writable<{ startSeconds: number; durationSeconds: number } | null>(null);

/** "Verse 5 of 36" — exact, known before any audio exists. */
export const verseCounter = writable<{ index: number; total: number } | null>(null);

/**
 * Progress through the whole chapter, in seconds. `position` is exact;
 * `duration` is estimated from the chapter's text length and sharpened against
 * the real pace as verses are generated — a chapter's true length cannot be
 * known without generating all of it, which would add the latency we refuse.
 */
export const chapterProgress = writable<{ position: number; duration: number } | null>(null);

export const isReadingActive = derived(readingState, ($s) =>
  $s === 'playing' || $s === 'paused' || $s === 'starting'
);

/**
 * Reading scripture, as opposed to plain text. The reader's top-bar controls
 * and anything else that only makes sense for a chapter of the Bible go by
 * this; plain text has the floating player instead.
 */
export const isBibleReadingActive = derived(
  [isReadingActive, readingSource],
  ([$active, $source]) => $active && $source.kind === 'bible'
);

/**
 * True whenever the engine is generating audio rather than playing it.
 *
 * Starting up is only the obvious case. Playback also waits when the buffer runs
 * dry mid-chapter, and after jumping to a verse that has not been generated yet
 * — and in both of those the state stays "playing", so without this the controls
 * would show a pause button while the app was busy, looking broken rather than
 * busy.
 */
const waitingForAudio = writable(false);

/** The wait for enough audio to start on, for the loading card. */
export interface ReadingPrep {
  /** When the part that can be timed began. Null while the voice loads. */
  from: number | null;
  /** When it should be ready, by the voice's measured speed. */
  until: number | null;
  /** A lighter voice would help: the one in use is a natural one. */
  lighterVoice: boolean;
}

/** Null whenever nothing is being waited for. */
export const readingPrep = writable<ReadingPrep | null>(null);

export const isPreparing = derived(
  [readingState, waitingForAudio],
  ([$state, $waiting]) => $state === 'starting' || $waiting
);

// ── internals ───────────────────────────────────────────────────────────────

const textStore = new IndexedDBTextStore();
const headingsStore = new HeadingsStore();

let queue: Utterance[] = [];      // what to say, in order, across chapters
let renderCursor = 0;             // next utterance to turn into audio
let segments: Segment[] = [];     // stitched, ready to play
let segmentIndex = 0;             // which segment is playing
let generation = 0;               // bumped to invalidate all in-flight work
let translation = '';
let voiceId = '';
let rate = 1;
/** Snapshotted at start, so a mid-read change to either can be detected. */
let greekPronunciation = 'modern';
let bilingualReading = false;
let sampleRate = 22050;
let tailBook = '';
let tailChapter = 0;
/**
 * The passages still to play, when playback is following a list rather than
 * Bible order. Null is the ordinary case: keep rolling into the next chapter.
 *
 * This is the one seam between "read this chapter and carry on" and "read
 * today's plan and stop". Everything downstream — the stitcher, the glow, the
 * progress bar, the lock screen — reads the queue and never knows the
 * difference.
 */
let playlist: Passage[] | null = null;
/** Index of the passage at the tail of the queue, for keying progress. */
let tailPassageIndex = 0;
/** True while reading plain text rather than scripture. */
let textMode = false;
/** Paragraphs numbered so far in this run. */
let paragraphCount = 0;
let currentUrl: string | null = null;
/** Element events are ours, not the user's, while a segment is being swapped. */
let swapping = false;
/** The segment the audio element holds, so its clock is only read against that one. */
let loadedSegment: Segment | null = null;

/** Measured pace, for the chapter-length estimate. */
let measuredChars = 0;
let measuredSeconds = 0;
/**
 * Lines that failed one after another. A single bad verse is dropped and
 * reading moves on; several in a row means the voice itself is not working,
 * and carrying on would scroll through the chapter in silence.
 */
let failedInARow = 0;
const MAX_FAILED_IN_A_ROW = 3;
/** Set by the sleep timer's "end of chapter": stop once we leave this chapter. */
let stopAfterChapter: { book: string; chapter: number } | null = null;

function secondsPerChar(): number {
  if (measuredChars < 200) return DEFAULT_SECONDS_PER_CHAR;
  return measuredSeconds / measuredChars;
}

function bufferedBytes(): number {
  let total = 0;
  for (let i = segmentIndex; i < segments.length; i++) total += segments[i].bytes;
  return total;
}

/** Seconds of audio ready beyond the one being played. */
function bufferedSecondsAhead(): number {
  let total = 0;
  for (let i = segmentIndex + 1; i < segments.length; i++) total += segments[i].seconds;
  return total;
}

// ── the governor ────────────────────────────────────────────────────────────
// Generating used to run wide open until the buffer was full, then stop: about
// 55 seconds of saturated graphics chip, 35 seconds idle, over and over. That is
// why the phone stuttered whenever it was touched and was flawless with the
// screen off. The work here is the same work, paced out.

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * True when nothing is being drawn — screen off, or the app in the background.
 * Either way generating costs the screen nothing, which is what the callers
 * below actually care about.
 */
function pageIsHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

function segmentSeconds(): number {
  return pageIsHidden() ? SEGMENT_SECONDS_HIDDEN : SEGMENT_SECONDS_VISIBLE;
}

function bufferAheadTarget(): number {
  return pageIsHidden() ? BUFFER_AHEAD_HIDDEN : BUFFER_AHEAD_VISIBLE;
}

/**
 * The generation banking audio with nothing playing, or -1. Banking runs flat
 * out: there is no audio to protect, and every moment of it is waited through.
 * Held as a generation so a newer start is never cleared by an older one ending.
 */
let primingGen = -1;
const priming = () => primingGen === generation;

/** Playback held to bank more after the speed was raised. Same idea. */
let holdGen = -1;
const holding = () => holdGen === generation;

function endPrep(): void {
  primingGen = -1;
  readingPrep.set(null);
  waitingForAudio.set(false);
}

/**
 * How fast each voice makes audio on this phone: recent audio over the work it
 * took, older pieces counting for less.
 *
 * Never assumed. 1.65x is a cold-device figure; ten minutes of sustained load
 * makes a phone throttle hard, and Piper is several times faster than Kokoro.
 * Kept from one reading to the next, so the second start knows straight away.
 */
const speeds = new Map<string, { audio: number; ms: number }>();
const SPEED_KEEP = 0.8;
/** Less than this is mostly the fixed cost of each piece, not the voice's speed. */
const SPEED_MIN_AUDIO = 4;
/** Voices heard in this run. The first piece of each also loads the voice, so it isn't timed. */
const heardVoices = new Set<string>();

function recordSpeed(voice: string, audioSeconds: number, workMs: number): void {
  if (audioSeconds <= 0 || workMs <= 0) return;
  if (!heardVoices.has(voice)) {
    heardVoices.add(voice);
    return;
  }
  const past = speeds.get(voice) ?? { audio: 0, ms: 0 };
  speeds.set(voice, {
    audio: past.audio * SPEED_KEEP + audioSeconds,
    ms: past.ms * SPEED_KEEP + workMs,
  });
}

/** Seconds of audio per second of work, or null before enough has been measured. */
function speedOf(voice: string): number | null {
  const known = speeds.get(voice);
  return known && known.audio >= SPEED_MIN_AUDIO ? known.audio / (known.ms / 1000) : null;
}

/**
 * The speed to expect for a line. A voice not measured yet (the one English
 * announcement in a Greek chapter) goes by the slowest one this run has.
 */
function speedFor(u: Utterance): number | null {
  const own = speedOf(u.voiceId ?? voiceId);
  if (own !== null) return own;
  let slowest: number | null = null;
  for (const voice of heardVoices) {
    const speed = speedOf(voice);
    if (speed !== null && (slowest === null || speed < slowest)) slowest = speed;
  }
  return slowest;
}

/** The session's voice makes audio slower than it is played, or only just keeps up. */
function barelyKeepsUp(): boolean {
  const speed = speedOf(voiceId);
  return speed !== null && speed < rate * MAKING_MARGIN;
}

/** Audio made and not yet played, counting what is left of the segment playing. */
function readySeconds(): number {
  const current = segments[segmentIndex];
  if (!current) return 0;
  const played = current === loadedSegment ? getSharedTtsAudio().currentTime : 0;
  return Math.max(0, current.seconds - played) + bufferedSecondsAhead();
}

/** Whether reading carries on past the end of the queue. */
function moreToCome(): boolean {
  if (textMode || get(stopAtChapterEnd)) return false;
  if (playlist) return playlist.length > 0;
  return get(continuousPlay) && !!nextChapterOf(tailBook, tailChapter);
}

/**
 * Seconds of making still needed before playback can run to the end of what is
 * queued without stopping. 0 is safe; null is not known yet, because the voice
 * hasn't been timed.
 *
 * `extra` is audio in the segment being built, `at` the next line to make.
 */
function makingLeft(extra = 0, at = renderCursor, minSeconds = 0): number | null {
  const ready = readySeconds() + extra;
  const pieces: PieceAhead[] = [];
  let total = ready;
  let work = 0;
  let speed: number | null = null;
  for (let i = at; i < queue.length; i++) {
    const u = queue[i];
    const seconds = u.seconds ?? u.text.length * secondsPerChar();
    if (u.pcm) {
      pieces.push({ gap: u.gapBefore, seconds, speed: Infinity });
    } else {
      speed = speedFor(u);
      if (speed === null) return null;
      pieces.push({ gap: u.gapBefore, seconds, speed });
      work += seconds / speed;
    }
    total += u.gapBefore + seconds;
  }
  const left = makingBeforeStart(ready, pieces, rate, minSeconds);
  if (total >= minSeconds || !moreToCome()) return left;
  // The queue ends before the least there should be, and the next chapter
  // isn't in it yet.
  return Math.max(left, work + (minSeconds - total) / (speed ?? speedOf(voiceId) ?? 1));
}

/** True when playback would run dry at this rate, so nothing may hold the voice back. */
const fallingShort = () => (makingLeft() ?? 0) > 0;

/** When the screen was last touched or scrolled. */
let lastTouched = 0;
const TOUCH_QUIET_MS = 400;

/**
 * Hold the next piece while the screen is being used, so scrolling and windows
 * get the chip to themselves. Only with plenty banked: running dry is worse.
 */
async function yieldToTouch(gen: number): Promise<void> {
  while (
    gen === generation &&
    !priming() &&
    !pageIsHidden() &&
    Date.now() - lastTouched < TOUCH_QUIET_MS &&
    readySeconds() >= BUFFER_FLOOR_SECONDS &&
    !fallingShort()
  ) {
    await sleep(100);
  }
}

/**
 * Rest after generating a piece, so the chip is not held for long stretches.
 *
 * The budget is worked out from the audio just produced rather than from any
 * assumed speed, which makes it self-correcting: when the phone is hot and a
 * verse takes longer, the rest shrinks on its own and eventually disappears.
 */
async function pace(audioSeconds: number, workMs: number): Promise<void> {
  if (priming() || audioSeconds <= 0) return;

  // The governor exists to protect the screen. With the screen off there is
  // nothing to protect, and holding back would be actively worse: JavaScript can
  // be throttled to occasional short slices out there, so every slice we do get
  // should be used in full rather than slept through.
  if (pageIsHidden()) return;

  const ahead = readySeconds();
  // The floor. Never hold back when there is little left to play.
  if (ahead < BUFFER_FLOOR_SECONDS || fallingShort()) return;

  const margin = ahead < bufferAheadTarget() * 0.5 ? CATCH_UP_MARGIN : CRUISE_MARGIN;
  // `rate` is the playback speed, so this is how fast audio is being consumed.
  const wanted = Math.max(0.25, rate) * margin;
  const restMs = (audioSeconds / wanted) * 1000 - workMs;
  if (restMs > 0) await sleep(Math.min(restMs, MAX_REST_MS));
}

// ── loading text ────────────────────────────────────────────────────────────

async function loadChapterUtterances(
  book: string,
  chapter: number,
  announce: AnnounceMode,
  range: VerseRange | null = null,
  passageIndex = 0,
  /** The session's own unless given: the saved opening is made outside a session. */
  tr: string = translation
): Promise<Utterance[]> {
  const settings = getTtsSettings();
  const rows = await textStore.getChapter(tr, book, chapter);

  const out: Utterance[] = [];

  // Every chapter says where it is. An automatic handoff takes its long pause
  // first, because the previous chapter has only just stopped speaking;
  // 'opening' is the same words with no silence in front, since pressing play
  // already had its wait while the first audio was made.
  //
  // Chapter 1 gets the two-part form — "The book of Mark", a beat, "Chapter 1"
  // — because that is where a book begins. Everywhere else the one-liner.
  const longForm = announce === 'book' || (announce === 'opening' && chapter === 1);
  const lead = announce === 'opening' ? 0 : GAP_BEFORE;

  if (longForm) {
    out.push({
      kind: 'announce', text: `The book of ${spokenBookName(book)}`,
      book, chapter, verse: null, gapBefore: lead, passageIndex,
    });
    out.push({
      kind: 'announce', text: `Chapter ${chapter}`,
      book, chapter, verse: null, gapBefore: GAP_MID, passageIndex,
    });
  } else if (announce === 'chapter' || announce === 'opening') {
    out.push({
      kind: 'announce', text: `${spokenBookName(book)} Chapter ${chapter}`,
      book, chapter, verse: null, gapBefore: lead, passageIndex,
    });
  }

  // Original-language chapters read from the per-word morphology rather than the
  // verse prose, so the spoken words line up with the highlighted ones.
  const greek = isGreekTranslation(tr)
    ? await loadGreekVerses(book, chapter, tr)
    : null;

  // The same headings the reader shows for this translation. They live in
  // their own table, not on the verse rows — reading them from the rows is why
  // this setting used to do nothing. Greek texts have none of their own and
  // borrow the BSB's English ones, which would land between Greek verses, so
  // they are left out there.
  const headings = settings.readHeadings && !isGreekTranslation(tr)
    ? await headingsStore.getChapterHeadings(book, chapter, tr)
    : null;

  let first = true;
  for (const row of rows) {
    // A plan passage can be part of a chapter — Mark 6:30-44. A null end means
    // to the end of the chapter, which is what the plan data uses for a passage
    // that runs off the bottom.
    if (range) {
      if (row.verse < range.startVerse) continue;
      if (range.endVerse !== null && row.verse > range.endVerse) continue;
    }
    const speech = extractSpeechText(row.text);
    const original = greek?.get(row.verse);
    if (!speech && !original) continue;
    let gapBefore = first && announce !== 'none' ? GAP_AFTER : 0;

    // Picked in the same order as the reader: a heading written into the verse
    // text, then the translation's headings table.
    const heading = headings
      ? spokenHeading(extractHeading(row.text).heading || headings.get(row.verse)?.heading || '')
      : '';
    if (heading) {
      out.push({
        kind: 'heading', text: heading, book, chapter, verse: null, headingFor: row.verse,
        gapBefore: first ? gapBefore : HEADING_GAP_BEFORE, passageIndex,
      });
      gapBefore = HEADING_GAP_AFTER;
    }

    if (original) {
      const route = greekSpeechRoute();
      out.push({
        kind: 'verse', text: original, book, chapter, verse: row.verse, gapBefore, passageIndex,
        voiceId: route.voiceId,
        espeakVoice: route.espeakVoice,
        substitutions: route.substitutions,
      });
      // Bilingual: the same verse again in English, close behind the Greek.
      if (settings.bilingualReading && speech) {
        out.push({
          kind: 'verse', text: speech, book, chapter, verse: row.verse, passageIndex,
          gapBefore: GAP_MID,
        });
      }
    } else if (speech) {
      // A Greek chapter stays on the Greek voice even when the per-word data
      // is missing. Deciding this from the morphology instead of the
      // translation is what let Greek text reach an English voice, which
      // reads it out letter by letter.
      const route = isGreekTranslation(tr) ? greekSpeechRoute() : null;
      out.push({
        kind: 'verse', text: speech, book, chapter, verse: row.verse, gapBefore, passageIndex,
        voiceId: route?.voiceId,
        espeakVoice: route?.espeakVoice,
        substitutions: route?.substitutions,
      });
    }
    first = false;
  }

  return out;
}

/**
 * A heading as it should be spoken, or '' when nothing speakable is left.
 *
 * KJV's carry italics tags. Psalm 119's headings are the Hebrew letter and its
 * name — "א (Alef)" in NET, "א ALEPH." in KJV — and an English voice cannot say
 * the letter, so only the name is read. A heading that is all brackets loses
 * them, and one in capitals is lowered, since a voice can spell capitals out
 * letter by letter.
 */
function spokenHeading(raw: string): string {
  let text = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/[֐-׿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const bracketed = text.match(/^\((.*)\)$/);
  if (bracketed) text = bracketed[1].trim();
  if (!text) return '';
  if (/[A-Z]{2}/.test(text) && !/[a-z]/.test(text)) {
    text = text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  // Ending on a stop gives the voice a falling, finished tone.
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Speakable Greek text per verse, or null when this chapter has no word data. */
async function loadGreekVerses(
  book: string,
  chapter: number,
  tr: string = translation
): Promise<Map<number, string> | null> {
  if (!canSpeakOriginal(tr)) return null;
  const rows = await getMorphologyForChapter(tr, book, chapter);
  if (rows.length === 0) return null;

  const byVerse = new Map<number, typeof rows>();
  for (const row of rows) {
    const list = byVerse.get(row.verse);
    if (list) list.push(row);
    else byVerse.set(row.verse, [row]);
  }

  const out = new Map<number, string>();
  for (const [verse, words] of byVerse) {
    const text = originalSpeechText(words, words[0]?.language ?? 'greek');
    if (text) out.set(verse, text);
  }
  return out;
}

// ── plain text ──────────────────────────────────────────────────────────────

/**
 * Cut a paragraph into pieces, breaking at sentence ends. Sentences are joined
 * while they come to at most `join`; one longer than `max` is broken at a comma
 * or semicolon, and failing that at a space.
 */
function splitForSpeech(text: string, join = JOIN_CHARS, max = MAX_CHUNK_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= join) return [clean];

  // Split only at a space after a stop, so "3.16" and "e.g." stay whole and
  // nothing between the pieces is lost.
  const sentences = clean.split(/(?<=[.!?]["'\u201d\u2019)\]]*)\s+/);
  const pieces: string[] = [];
  let current = '';
  for (const raw of sentences) {
    for (const sentence of breakLong(raw.trim(), max)) {
      if (current && current.length + 1 + sentence.length > join) {
        pieces.push(current);
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

/** One over-long sentence as pieces that each fit. */
function breakLong(sentence: string, max: number): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(window.lastIndexOf('; '), window.lastIndexOf(', '));
    if (cut < max / 3) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max - 1;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * A passage of plain text as utterances. `lead` is the silence before its
 * first word: none for a start you asked for, a chapter's pause for a handoff.
 */
function textUtterances(passage: TextPassage, passageIndex: number, lead: number): Utterance[] {
  const out: Utterance[] = [];
  let gap = PARAGRAPH_GAP;
  for (const spoken of passage.paragraphs) {
    const isTitle = typeof spoken !== 'string';
    const paragraph = isTitle ? spoken.title : spoken;
    const short = OPENING_PIECES - out.length;
    let pieces: string[];
    if (short > 0) {
      const opening = splitForSpeech(paragraph, OPENING_JOIN, OPENING_CHARS);
      pieces = [...opening.slice(0, short), ...splitForSpeech(opening.slice(short).join(' '))];
    } else {
      pieces = splitForSpeech(paragraph);
    }
    if (pieces.length === 0) continue;
    const number = paragraphCount++;
    pieces.forEach((text, i) => {
      out.push({
        kind: 'paragraph', text, book: '', chapter: 0, verse: null,
        paragraph: number, title: passage.title, passageIndex,
        gapBefore: i > 0 ? 0 : out.length === 0 ? lead : gap,
      });
    });
    gap = isTitle ? TITLE_GAP : PARAGRAPH_GAP;
  }
  return out;
}

/**
 * Append what comes next. False at the end of the road.
 *
 * Following a playlist that is what "next" means; otherwise it is the chapter
 * after the queue's tail, in Bible order. A playlist running out is how plan
 * playback stops at the end of the day instead of rolling onward.
 */
async function extendQueue(): Promise<boolean> {
  // Plain text is one passage and ends with it. It never carries on into the
  // next chapter, and never into Bible order.
  if (textMode) return false;

  if (playlist) {
    const next = playlist.shift();
    if (!next) return false;

    tailPassageIndex++;
    const utterances = await loadChapterUtterances(
      next.book,
      next.chapter,
      // Spoken like a handoff, because that is what it is — the long pause and
      // the book's name when the reading crosses from Genesis into Psalms.
      next.book === tailBook ? 'chapter' : 'book',
      passageRange(next),
      tailPassageIndex
    );
    // An empty passage is skipped rather than ending the day — a missing
    // chapter in one pack should not silence the rest of the reading.
    if (utterances.length === 0) return extendQueue();

    queue = [...queue, ...utterances];
    tailBook = next.book;
    tailChapter = next.chapter;
    console.log(`🔊 Read Aloud queued ${next.book} ${next.chapter} (plan)`);
    return true;
  }

  const next = nextChapterOf(tailBook, tailChapter);
  if (!next) return false;

  tailPassageIndex++;
  const utterances = await loadChapterUtterances(
    next.book,
    next.chapter,
    next.newBook ? 'book' : 'chapter',
    null,
    tailPassageIndex
  );
  if (utterances.length === 0) return false;

  queue = [...queue, ...utterances];
  tailBook = next.book;
  tailChapter = next.chapter;
  console.log(`🔊 Read Aloud queued ${next.book} ${next.chapter}`);
  return true;
}

/** The verse range of a passage, or null when it is a whole chapter. */
function passageRange(p: Passage): VerseRange | null {
  if (p.startVerse === undefined && (p.endVerse === undefined || p.endVerse === null)) return null;
  return { startVerse: p.startVerse ?? 1, endVerse: p.endVerse ?? null };
}

// ── chapter length estimate ─────────────────────────────────────────────────

function estimateChapterSeconds(passageIndex: number): number {
  let known = 0;
  let unknownChars = 0;
  let gaps = 0;
  for (const u of queue) {
    if (u.passageIndex !== passageIndex) continue;
    gaps += u.gapBefore;
    if (u.seconds !== undefined) known += u.seconds;
    else unknownChars += u.text.length;
  }
  return known + gaps + unknownChars * secondsPerChar();
}

/** Assign each utterance its offset from the start of its own passage. */
function recomputeChapterOffsets(passageIndex: number): void {
  let offset = 0;
  for (const u of queue) {
    if (u.passageIndex !== passageIndex) continue;
    offset += u.gapBefore;
    u.chapterOffset = offset;
    offset += u.seconds ?? u.text.length * secondsPerChar();
  }
}

// ── rendering and stitching ─────────────────────────────────────────────────

async function renderUtterance(u: Utterance, gen: number): Promise<boolean> {
  try {
    const blob = await synthesizeSpeech(u.text, u.voiceId ?? voiceId, {
      espeakVoice: u.espeakVoice,
      substitutions: u.substitutions,
    });
    if (gen !== generation) return false;
    void reportBackendOnce();
    const wav = readWav(await blob.arrayBuffer());
    if (gen !== generation) return false;

    sampleRate = wav.sampleRate;
    u.sampleRate = wav.sampleRate;
    u.pcm = wav.pcm;
    u.seconds = wav.seconds;

    measuredChars += u.text.length;
    measuredSeconds += wav.seconds;
    failedInARow = 0;
    return true;
  } catch (err: any) {
    if (gen !== generation) return false;
    // A missing voice is not a bad verse — every verse will fail the same way,
    // and carrying on would read Greek in whatever voice happens to be loaded.
    // That is exactly how this feature shipped broken, so it stops here.
    if (err?.code === 'VOICE_NOT_INSTALLED') {
      console.error('🔊 Read Aloud stopped: required voice is not installed', err);
      readingError.set('The voice for this text is not downloaded yet.');
      readingState.set('voice-needed');
      // Nothing on screen shows readingError, and the stop that follows resets
      // it, so say it where it will be seen.
      showNotice("This voice isn't fully downloaded. Tap the talking head to get it again.", 'error');
      return false;
    }
    console.warn('🔊 Read Aloud could not render an utterance:', err);
    if (++failedInARow >= MAX_FAILED_IN_A_ROW) {
      console.error('🔊 Read Aloud stopped: the voice is not producing sound');
      readingError.set('Read Aloud could not make sound with this voice.');
      readingState.set('error');
      showNotice('Read Aloud could not make sound with this voice.', 'error');
      return false;
    }
    // Drop it rather than wedging the queue on one bad verse.
    u.pcm = new Uint8Array(0);
    u.seconds = 0;
    return true;
  }
}

/**
 * Whether what is banked will do to start on, asked after every piece while
 * nothing is playing: the audio in the segment being built, and the next line.
 */
type Enough = (extra: number, at: number) => boolean;

/**
 * Build one segment: render utterances and join them, with their pauses as real
 * silence, until the target length is reached.
 */
async function buildSegment(gen: number, enough?: Enough): Promise<boolean> {
  const pieces: Uint8Array[] = [];
  const marks: Mark[] = [];
  /** Chapters this segment reached into, so their offsets are redone once each. */
  const touched = new Set<number>();
  let seconds = 0;
  // A segment is one WAV, so everything in it has to share a rate. Bilingual
  // reading can alternate voices that do not (the Compact English voice is
  // 16 kHz where Greek is 22.05 kHz), so the segment ends at the change instead
  // of splicing mismatched samples into noise.
  let segmentRate = 0;
  // Moved on in `renderCursor` only once the segment is in: a seek abandons a
  // build partway, and the lines in it would never be read.
  let at = renderCursor;

  // Long segments are the goal, but never at the cost of a silence. If the
  // player has nothing queued behind what it is playing, hand over whatever is
  // ready instead of holding out for the full length. When the generator is
  // behind, segments come out short and playback keeps moving; once it is ahead
  // they grow back to full length on their own.
  const starving = () => segments.length - segmentIndex <= 1;

  while (gen === generation) {
    if (at >= queue.length) {
      // Out of planned text. Continue into the next chapter, if we are going to.
      // A playlist carries its own idea of what comes next, so it does not ask
      // the continuous-play setting — the list itself is what ends the run.
      if (get(stopAtChapterEnd)) break;
      if (!playlist && !get(continuousPlay)) break;
      if (!(await extendQueue())) break;
      if (gen !== generation) return false;
      continue;
    }

    const u = queue[at];
    // Where the voice can't keep up, a segment ends with its chapter, so the
    // wait for the next one falls between them (see playSegment).
    if (
      marks.length > 0 &&
      u.passageIndex !== marks[marks.length - 1].utterance.passageIndex &&
      barelyKeepsUp()
    ) break;

    if (!u.pcm) {
      if (!enough) await yieldToTouch(gen);
      if (gen !== generation) return false;
      const startedAt = Date.now();
      if (!(await renderUtterance(u, gen))) return false;
      const workMs = Date.now() - startedAt;
      recordSpeed(u.voiceId ?? voiceId, u.seconds ?? 0, workMs);
      // Rest before the next one, so the graphics chip is handed back to the
      // screen between pieces instead of being held for a solid minute.
      await pace(u.seconds ?? 0, workMs);
      if (gen !== generation) return false;
    }

    // Leave it for the next segment, rendered audio and all — the cursor does
    // not advance, so nothing is lost and nothing is synthesized twice.
    const rate = u.sampleRate ?? sampleRate;
    if (marks.length > 0 && rate !== segmentRate) break;
    segmentRate = rate;

    // The pause before an utterance becomes part of the audio, so the player
    // never stops between chapters — silence is just quiet audio.
    if (u.gapBefore > 0) {
      const gap = silencePcm(u.gapBefore, segmentRate);
      pieces.push(gap);
      seconds += u.gapBefore;
    }

    marks.push({ utterance: u, startSeconds: seconds });
    if (u.pcm && u.pcm.byteLength > 0) {
      pieces.push(u.pcm);
      seconds += u.seconds ?? 0;
    }
    at++;
    touched.add(u.passageIndex);

    if (seconds >= segmentSeconds()) break;
    if (enough) {
      // Nothing is playing, so the only question is whether to start.
      if (enough(seconds, at)) break;
      continue;
    }
    // Playing the last thing we have, or playback is waiting on a bank: get
    // this out now rather than making it wait for the full length.
    if ((starving() || priming()) && seconds > 0) break;
  }

  // Once per chapter touched, not once per verse. This walks the whole queue,
  // so calling it inside the loop above made building a segment cost the square
  // of the queue length — around a million steps with a few chapters banked.
  // Nothing reads an offset mid-build, so the end is soon enough.
  for (const index of touched) recomputeChapterOffsets(index);

  if (marks.length === 0 || gen !== generation) return false;

  renderCursor = at;
  segments = [
    ...segments,
    { blob: joinPcm(pieces, segmentRate), seconds: pcmSeconds(pieces, segmentRate), bytes: pieces.reduce((n, p) => n + p.byteLength, 0), marks },
  ];

  // The samples are now inside the segment; drop the per-utterance copies so we
  // are not holding the same audio twice.
  for (const mark of marks) mark.utterance.pcm = undefined;

  return true;
}

/**
 * Every build goes through here, one at a time.
 *
 * This used to be a `filling` boolean, which quietly did two incompatible jobs:
 * a lock ("do not build twice at once") and a signal ("more audio is coming").
 * Straight after a jump those mean opposite things — the flag says work is in
 * flight while that work is stale and about to abandon itself — so a request to
 * build was refused, playback saw the flag clear a moment later, concluded there
 * was nothing left, and stopped. A queue cannot lose a request that way.
 */
let buildChain: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = buildChain.then(task, task);
  buildChain = run.catch(() => {});
  return run;
}

/** Build segments until there is enough audio banked ahead. */
/**
 * " on the graphics chip" / " on the processor", or "" when nothing has been
 * synthesized yet or the voice is a Piper one. Never throws — a diagnostic must
 * not be able to break playback.
 */
let backendReported = false;

/**
 * Say which chip is in use, once per session, as soon as one clip exists.
 *
 * Previously this was only mentioned when generation fell behind — so a run
 * that kept up said nothing at all, and there was no way to tell a working
 * graphics chip from a working processor. That silence is what made a muffled
 * graphics-chip run indistinguishable from an ordinary one.
 */
async function reportBackendOnce(): Promise<void> {
  if (backendReported) return;
  backendReported = true;
  const where = await describeSpeechBackend();
  if (where) console.log(`🔊 Read Aloud is running${where}`);
}

async function describeSpeechBackend(): Promise<string> {
  try {
    const info = getVoiceInfo(voiceId);
    if (!info || info.engine !== 'kokoro') return '';
    const { chip, reason } = await kokoroBackend();
    if (chip === 'webgpu') return ' on the graphics chip';
    if (chip === 'wasm') {
      return ` on the processor${reason ? ` (graphics chip unavailable: ${reason})` : ''}`;
    }
    return '';
  } catch {
    return '';
  }
}

async function fillLoop(gen: number): Promise<void> {
  while (gen === generation) {
    // Playback is waiting on a bank of its own, queued behind this.
    if (priming()) break;
    // A voice that can't keep up works ahead as far as it can, and never stops
    // while the reading would run dry.
    const short = fallingShort();
    const target = barelyKeepsUp() ? BUFFER_AHEAD_HIDDEN : bufferAheadTarget();
    if (!short && bufferedSecondsAhead() >= target) break;
    if (bufferedBytes() >= (short ? BANK_MAX_BYTES : BUFFER_MAX_BYTES)) break;
    if (!(await buildSegment(gen))) break;
  }
}

function kickFiller(): void {
  const gen = generation;
  void serialize(() => fillLoop(gen));
}

/** Build exactly one segment, waiting for any build already running. */
function buildOne(gen: number, enough: Enough): Promise<boolean> {
  return serialize(() => (gen === generation ? buildSegment(gen, enough) : Promise.resolve(false)));
}

/** The least to bank before starting, on top of what the forecast asks for. */
function leastBank(): number {
  return voiceUsesGraphicsChip(voiceId) ? HEAD_START_SECONDS : 0;
}

/**
 * Bank audio with nothing playing, until the reading can start and not stop.
 *
 * It waits as long as that takes. On most phones it is several seconds; where
 * the voice is slower than playback it can be minutes, so the wait is timed for
 * the loading card, which also offers the way to a lighter voice.
 */
async function bank(gen: number, minSeconds = 0, maxWaitMs = Infinity): Promise<void> {
  const started = Date.now();
  let from: number | null = null;

  primingGen = gen;
  waitingForAudio.set(true);
  const lighterVoice =
    voiceUsesGraphicsChip(voiceId) && queue.slice(renderCursor).some((u) => !u.voiceId);
  // Not at the end of the text, where there may be nothing more to wait for.
  if (renderCursor < queue.length) readingPrep.set({ from, until: null, lighterVoice });

  const enough: Enough = (extra, at) => {
    const left = makingLeft(extra, at, minSeconds);
    const now = Date.now();
    if (left !== null && (at < queue.length || extra > 0)) {
      from ??= now;
      if (priming()) readingPrep.set({ from, until: now + left * 1000, lighterVoice });
    }
    return left === 0 || now - started >= maxWaitMs || bufferedBytes() >= BANK_MAX_BYTES;
  };

  try {
    while (gen === generation) {
      const start = enough(0, renderCursor);
      if (start && readySeconds() > 0) break;
      // A build that yields nothing is the end of the text.
      if (!(await buildOne(gen, enough))) break;
    }
  } finally {
    // Unless a newer start is already waiting on a bank of its own.
    if (primingGen === gen) endPrep();
  }

  // Whatever else happens, keep banking in the background.
  kickFiller();
}

// ── playback ────────────────────────────────────────────────────────────────

function releaseUrl(): void {
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl);
    currentUrl = null;
  }
}

async function playSegment(gen: number, seekSeconds = 0): Promise<void> {
  if (gen !== generation) return;
  const wasPaused = get(readingState) === 'paused';

  if (segmentIndex >= segments.length) {
    // Nothing ready: a jump to somewhere not made yet, the end of the text, or
    // the voice fell behind. Bank enough to go on without stopping again,
    // rather than playing each piece as it lands with a silence after it.
    const ranDry = segments.length > 0;
    const speed = speedOf(voiceId);
    if (ranDry && speed !== null && speed < rate) {
      // Name the chip. "Behind" on the processor means the fast path was never
      // taken and the fix is elsewhere; "behind" on the graphics chip means it
      // is genuinely this slow here. Without the distinction the two look the
      // same, which is exactly how a silent fallback stayed invisible.
      const playing = rate;
      void describeSpeechBackend().then((where) => {
        console.warn(
          `🔊 Read Aloud is behind: generating ${speed.toFixed(2)}x` +
            `${where} against ${playing.toFixed(2)}x playback`
        );
      });
    }
    // After a jump the old place is still talking.
    swapping = true;
    getSharedTtsAudio().pause();
    await bank(gen, ranDry ? leastBank() : 0);
    if (gen !== generation) return;
    if (segmentIndex >= segments.length) {
      finish();
      return;
    }
  } else if (seekSeconds === 0 && startsNewPassage() && fallingShort()) {
    // A voice that can't keep up needs a wait somewhere. Between chapters is
    // the place for it, not partway through one.
    await bank(gen);
    if (gen !== generation) return;
  }

  const segment = segments[segmentIndex];
  const audio = getSharedTtsAudio();

  swapping = true;
  loadedSegment = segment;
  releaseUrl();
  currentUrl = URL.createObjectURL(segment.blob);
  audio.src = currentUrl;
  audio.playbackRate = rate;
  audio.volume = 1;

  audio.onended = () => {
    if (gen !== generation) return;
    segmentIndex++;
    trimPlayed();
    kickFiller();
    void playSegment(gen);
  };
  audio.onerror = () => {
    if (gen !== generation) return;
    readingState.set('error');
    readingError.set('Audio playback failed.');
  };

  try {
    if (seekSeconds > 0) audio.currentTime = seekSeconds;
    // Paused while this was being made: it waits for the play button.
    if (!wasPaused && get(readingState) === 'paused') {
      swapping = false;
      updatePositionFromClock();
      return;
    }
    await audio.play();
  } catch (err: any) {
    swapping = false;
    if (gen !== generation) return;
    readingState.set('error');
    readingError.set(err?.message ?? 'Playback blocked — press play again.');
    return;
  }
  swapping = false;
  if (gen !== generation) return;

  readingState.set('playing');
  updatePositionFromClock();
  kickFiller();
}

/** Whether the segment about to play begins a new chapter or plan passage. */
function startsNewPassage(): boolean {
  const before = segments[segmentIndex - 1]?.marks;
  const next = segments[segmentIndex]?.marks;
  if (!before?.length || !next?.length) return false;
  return before[before.length - 1].utterance.passageIndex !== next[0].utterance.passageIndex;
}

/**
 * The speed was raised. What is banked now lasts less long, so work the wait
 * out again, and if it falls short hold here, once, rather than run dry later.
 */
async function recheckAfterSpeedUp(): Promise<void> {
  if (get(readingState) !== 'playing' || priming() || !fallingShort()) return;
  const gen = generation;
  const audio = getSharedTtsAudio();
  holdGen = gen;
  audio.pause();
  await bank(gen);
  if (gen !== generation) return;
  if (get(readingState) === 'playing') {
    await audio.play().catch(() => {
      if (gen === generation) readingState.set('paused');
    });
  }
  if (holdGen === gen) holdGen = -1;
}

/**
 * The voice was changed while the reading was still loading, which is what the
 * loading card's button is for: load again from the same line in the new one.
 */
function reloadInVoice(newVoice: string): void {
  const from = holding()
    ? currentMark()?.utterance
    : segments[segmentIndex]?.marks[0]?.utterance ?? queue[renderCursor];
  voiceId = newVoice;
  const index = from ? queue.indexOf(from) : -1;
  // Still looking up the text: it goes on in the new voice by itself.
  if (index === -1) return;

  const gen = ++generation;
  for (let i = index; i < queue.length; i++) {
    queue[i].pcm = undefined;
    queue[i].seconds = undefined;
    queue[i].sampleRate = undefined;
  }
  renderCursor = index;
  segments = [];
  segmentIndex = 0;
  lastVerseKey = '';
  measuredChars = 0;
  measuredSeconds = 0;
  heardVoices.clear();
  void playSegment(gen);
}

/** Drop segments already played; keep one behind so a small rewind is cheap. */
function trimPlayed(): void {
  const drop = segmentIndex - 1;
  if (drop <= 0) return;
  segments = segments.slice(drop);
  segmentIndex -= drop;
}

/**
 * Which utterance is being spoken, worked out from the playback clock rather
 * than from starting each verse — there is no per-verse event any more.
 */
function currentMark(): Mark | null {
  const segment = segments[segmentIndex];
  if (!segment) return null;
  const t = getSharedTtsAudio().currentTime;
  let found: Mark | null = null;
  for (const mark of segment.marks) {
    if (mark.startSeconds <= t) found = mark;
    else break;
  }
  return found ?? segment.marks[0] ?? null;
}

let lastVerseKey = '';

function updatePositionFromClock(): void {
  const mark = currentMark();
  if (!mark) return;
  const u = mark.utterance;

  if (u.kind === 'paragraph') {
    updateTextPositionFromClock(mark);
    return;
  }

  // "End of chapter" beats auto-advance — stop the moment we leave it.
  if (stopAfterChapter && (u.book !== stopAfterChapter.book || u.chapter !== stopAfterChapter.chapter)) {
    stopAfterChapter = null;
    cancelSleepTimer();
    stopReading();
    return;
  }

  const key = `${u.passageIndex}|${u.book}|${u.chapter}|${u.verse ?? (u.headingFor ? `h${u.headingFor}` : 'a')}`;
  if (key !== lastVerseKey) {
    lastVerseKey = key;
    readingPosition.set({
      translation, book: u.book, chapter: u.chapter, verse: u.verse,
      passageIndex: u.passageIndex,
    });

    if (u.verse !== null) {
      // The reader's highlight, glow and follow-scroll already read this.
      ttsCurrentVerse.set({ book: u.book, chapter: u.chapter, verse: u.verse });
      currentVerseWindow.set({
        startSeconds: mark.startSeconds,
        durationSeconds: u.seconds ?? 0,
      });
    } else {
      // A spoken announcement or heading — no verse is being read, so the page
      // goes quiet rather than leaving the previous verse lit with its glow
      // still sweeping.
      ttsCurrentVerse.set(null);
      currentVerseWindow.set(null);
    }

    refreshChapterInfo(u.passageIndex, u.verse ?? u.headingFor ?? null);
  }

  // Progress through the chapter: where this utterance starts, plus how far
  // into it we are. Exact, even though the chapter total is an estimate.
  const into = Math.max(0, getSharedTtsAudio().currentTime - mark.startSeconds);
  const position = (u.chapterOffset ?? 0) + into;
  chapterProgress.set({ position, duration: Math.max(position, estimateChapterSeconds(u.passageIndex)) });
}

/**
 * Plain text's half of the above. No verse is being read, so the reader's
 * position, highlight and glow are left empty — that is what keeps the Bible
 * page from following along. Only the title and the progress move.
 */
function updateTextPositionFromClock(mark: Mark): void {
  const u = mark.utterance;

  const key = `${u.passageIndex}|p${u.paragraph}`;
  if (key !== lastVerseKey) {
    lastVerseKey = key;
    const title = u.title ?? '';
    const source = get(readingSource);
    if (source.kind !== 'text' || source.title !== title) {
      readingSource.set({ kind: 'text', title });
    }
  }

  const into = Math.max(0, getSharedTtsAudio().currentTime - mark.startSeconds);
  const position = (u.chapterOffset ?? 0) + into;
  chapterProgress.set({ position, duration: Math.max(position, estimateChapterSeconds(u.passageIndex)) });
}

function refreshChapterInfo(passageIndex: number, verse: number | null): void {
  // Bilingual reading queues each verse twice (original, then English), but it
  // is still one verse as far as the counter and the jump list are concerned.
  const verses = [
    ...new Set(
      queue
        .filter((u) => u.kind === 'verse' && u.passageIndex === passageIndex)
        .map((u) => u.verse as number)
    ),
  ];
  readingVerseList.set(verses);

  if (verse === null) {
    verseCounter.set(verses.length > 0 ? { index: 0, total: verses.length } : null);
    return;
  }
  const index = verses.indexOf(verse);
  verseCounter.set({ index: index >= 0 ? index + 1 : 0, total: verses.length });
}

/**
 * Bumped when the queue is played out, as opposed to stopped.
 *
 * The plan ticker needs to tell those apart: reaching the end of the day marks
 * the last passage read, pressing stop halfway through it does not. A store
 * rather than a call, so the engine keeps knowing nothing about the plan — the
 * same one-way arrangement as the sleep timer.
 */
export const readingFinished = writable<number>(0);

function finish(): void {
  console.log('🔊 Read Aloud finished');
  readingFinished.update((n) => n + 1);
  stopReading();
}

// ── saved opening ───────────────────────────────────────────────────────────
// The alarm's Start reading used to begin from nothing: load the voice, bank
// a head start, then speak. The opening is the first minute or so of a
// chapter made ahead of time and kept on the device (savedOpening.ts). A start
// whose first lines are exactly the saved ones plays it at once and builds on
// from the line after it while it plays. A plan day's opening is made from its
// first passage, which on a Gospel Harmony day can start partway into a chapter.

/**
 * How much the saved opening holds. Long enough for a cold voice to load and
 * the next pieces to be made before it runs out.
 */
export const OPENING_SECONDS = 60;

let openingGen = 0;
let openingInFlight: { key: string; promise: Promise<boolean> } | null = null;

/** A line as the voice would say it: words, voice, pronunciation and pause. */
function lineKey(u: Utterance): string {
  return JSON.stringify([u.kind, u.text, u.voiceId ?? '', u.espeakVoice ?? '', u.substitutions ?? null, u.gapBefore]);
}

function openingFits(
  saved: SavedOpening,
  tr: string,
  book: string,
  chapter: number,
  voice: string,
  utterances: Utterance[]
): boolean {
  if (saved.translation !== tr || saved.book !== book || saved.chapter !== chapter) return false;
  if (saved.voiceId !== voice) return false;
  if (saved.lines.length === 0 || saved.lines.length > utterances.length) return false;
  return saved.lines.every((line, i) => line === lineKey(utterances[i]));
}

/** Stop making an opening (after the line in hand): Read Aloud wants the voice, or the app is being left. */
export function cancelOpening(): void {
  openingGen++;
  openingInFlight = null;
}

/** Whether a saved opening fits this passage as Read Aloud would start it now. */
export async function openingReady(tr: string, passage: Passage): Promise<boolean> {
  try {
    const saved = await readSavedOpening();
    if (!saved) return false;
    const utterances = await loadChapterUtterances(passage.book, passage.chapter, 'opening', passageRange(passage), 0, tr);
    return openingFits(saved, tr, passage.book, passage.chapter, getTtsSettings().voiceId, utterances);
  } catch {
    return false;
  }
}

/**
 * Make and save the opening of a passage (a whole chapter, or a plan day's
 * first passage), the same lines, announcement and voice a real start would
 * use. Does nothing when the saved one already fits, and stands aside while
 * Read Aloud is on. True once a fitting opening is saved. A second call for
 * the same passage while one is being made shares it.
 */
export function makeOpening(
  tr: string,
  passage: Passage,
  targetSeconds = OPENING_SECONDS
): Promise<boolean> {
  const range = passageRange(passage);
  const key = JSON.stringify([tr, passage.book, passage.chapter, range]);
  if (openingInFlight?.key === key) return openingInFlight.promise;
  const gen = ++openingGen;
  const promise: Promise<boolean> = buildOpening(gen, tr, passage.book, passage.chapter, range, targetSeconds).finally(() => {
    if (openingInFlight?.promise === promise) openingInFlight = null;
  });
  openingInFlight = { key, promise };
  return promise;
}

async function buildOpening(
  gen: number,
  tr: string,
  book: string,
  chapter: number,
  range: VerseRange | null,
  targetSeconds: number
): Promise<boolean> {
  const stale = () => gen !== openingGen || get(isReadingActive);
  try {
    if (stale()) return false;
    const voice = getTtsSettings().voiceId;
    if (!(await isVoiceInstalled(voice))) return false;
    const utterances = await loadChapterUtterances(book, chapter, 'opening', range, 0, tr);
    if (utterances.length === 0 || stale()) return false;

    const saved = await readSavedOpening();
    if (
      saved &&
      openingFits(saved, tr, book, chapter, voice, utterances) &&
      (saved.seconds >= targetSeconds || saved.lines.length === utterances.length)
    ) {
      return true;
    }

    const needed = utterances.find((u) => u.voiceId && u.voiceId !== voice)?.voiceId;
    if (needed && !(await isVoiceInstalled(needed))) return false;

    const pieces: Uint8Array[] = [];
    const marks: SavedOpening['marks'] = [];
    const lines: string[] = [];
    let seconds = 0;
    let rate = 0;
    for (const u of utterances) {
      if (stale()) return false;
      const blob = await synthesizeSpeech(u.text, u.voiceId ?? voice, {
        espeakVoice: u.espeakVoice,
        substitutions: u.substitutions,
      });
      if (stale()) return false;
      const wav = readWav(await blob.arrayBuffer());
      // One WAV has one rate; the engine starts a new segment at a change too.
      if (rate && wav.sampleRate !== rate) break;
      rate = wav.sampleRate;
      if (u.gapBefore > 0) {
        pieces.push(silencePcm(u.gapBefore, rate));
        seconds += u.gapBefore;
      }
      marks.push({ startSeconds: seconds, seconds: wav.seconds });
      pieces.push(wav.pcm);
      seconds += wav.seconds;
      lines.push(lineKey(u));
      if (seconds >= targetSeconds) break;
    }
    if (marks.length === 0 || stale()) return false;

    await writeSavedOpening({
      translation: tr,
      book,
      chapter,
      voiceId: voice,
      lines,
      wav: joinPcm(pieces, rate),
      sampleRate: rate,
      marks,
      seconds: pcmSeconds(pieces, rate),
      madeAt: Date.now(),
    });
    const from = range ? `:${range.startVerse}` : '';
    console.log(`🔊 Saved opening for ${book} ${chapter}${from}: ${lines.length} lines, ${seconds.toFixed(0)} s`);
    return true;
  } catch (err) {
    console.warn('[Opening] could not make the saved opening:', err);
    return false;
  }
}

/**
 * Hand the saved opening to the engine as its first segment, as if it had just
 * been built: its lines get their lengths, and building carries on after them.
 */
function useOpening(opening: SavedOpening, utterances: Utterance[]): void {
  const marks: Mark[] = opening.marks.map((m, i) => {
    const u = utterances[i];
    u.seconds = m.seconds;
    u.sampleRate = opening.sampleRate;
    measuredChars += u.text.length;
    measuredSeconds += m.seconds;
    return { utterance: u, startSeconds: m.startSeconds };
  });
  sampleRate = opening.sampleRate;
  segments = [{ blob: opening.wav, seconds: opening.seconds, bytes: opening.wav.size, marks }];
  renderCursor = marks.length;
}

// ── public API ──────────────────────────────────────────────────────────────

export interface StartOptions {
  /** An alarm: speak within ALARM_MAX_WAIT_MS, whatever has been made by then. */
  alarm?: boolean;
}

/** Bank before the first word of a start. */
function bankToStart(gen: number, opts: StartOptions = {}): Promise<void> {
  return opts.alarm ? bank(gen, HEAD_START_SECONDS, ALARM_MAX_WAIT_MS) : bank(gen, leastBank());
}

/**
 * Begin reading. Must be called from a user gesture: the audio element is
 * unlocked synchronously here so every later programmatic play is allowed,
 * including chapter handoffs hours later with the screen off.
 */
export async function startReading(
  translationId: string,
  book: string,
  chapter: number,
  verse: number | null = null,
  opts: StartOptions = {}
): Promise<void> {
  unlockTtsAudio();

  stopReading();
  cancelOpening();
  const gen = ++generation;

  const settings = getTtsSettings();
  translation = translationId;
  voiceId = settings.voiceId;
  rate = settings.rate;
  greekPronunciation = settings.greekPronunciation;
  bilingualReading = settings.bilingualReading;

  readingState.set('starting');
  readingError.set('');

  try {
    if (!(await isVoiceInstalled(voiceId))) {
      readingState.set('voice-needed');
      return;
    }
    if (gen !== generation) return;

    // 'opening': a chapter you started yourself still says where it is, with
    // no silence first — the wait for the first audio was the pause.
    const utterances = await loadChapterUtterances(book, chapter, 'opening');
    if (gen !== generation) return;
    if (utterances.length === 0) {
      readingState.set('error');
      readingError.set(
        isGreekTranslation(translationId) && !canSpeakOriginal(translationId)
          ? 'This text has no word-by-word data, so it cannot be read aloud yet.'
          : 'No text available for this chapter.'
      );
      return;
    }

    // Greek can be voiced by a model the user has not downloaded yet.
    const needed = utterances.find((u) => u.voiceId && u.voiceId !== voiceId)?.voiceId;
    if (needed && !(await isVoiceInstalled(needed))) {
      readingState.set('voice-needed');
      return;
    }
    if (gen !== generation) return;

    // Made ahead of time for the alarm: used only when its lines are exactly
    // the ones this start would read.
    const saved = verse === null ? await readSavedOpening() : null;
    if (gen !== generation) return;
    const opening = saved && openingFits(saved, translationId, book, chapter, voiceId, utterances) ? saved : null;

    queue = utterances;
    renderCursor = verse === null ? 0 : Math.max(0, utterances.findIndex((u) => u.verse === verse));
    segments = [];
    segmentIndex = 0;
    tailBook = book;
    tailChapter = chapter;
    tailPassageIndex = 0;
    lastVerseKey = '';
    if (opening) useOpening(opening, utterances);
    recomputeChapterOffsets(0);
    refreshChapterInfo(0, verse);

    if (opening) {
      console.log(`🔊 Read Aloud starting from the saved opening (${opening.seconds.toFixed(0)} s)`);
      kickFiller();
    } else {
      await bankToStart(gen, opts);
    }
    if (gen !== generation) return;

    await playSegment(gen);
  } catch (err: any) {
    if (gen !== generation) return;
    readingState.set('error');
    readingError.set(err?.message ?? 'Could not start reading.');
  }
}

/**
 * Begin reading a list of passages, in the order given, stopping at the end.
 *
 * The same engine as `startReading` — it simply fills the queue from a list
 * instead of from Bible order. Must be called from a user gesture for the same
 * reason: the audio element is unlocked synchronously so every later handoff is
 * allowed, including ones hours later with the screen off.
 */
export async function startReadingPlaylist(
  translationId: string,
  passages: Passage[],
  opts: StartOptions = {}
): Promise<void> {
  unlockTtsAudio();

  stopReading();
  cancelOpening();
  if (passages.length === 0) return;
  const gen = ++generation;

  const settings = getTtsSettings();
  translation = translationId;
  voiceId = settings.voiceId;
  rate = settings.rate;
  greekPronunciation = settings.greekPronunciation;
  bilingualReading = settings.bilingualReading;

  readingState.set('starting');
  readingError.set('');

  try {
    if (!(await isVoiceInstalled(voiceId))) {
      readingState.set('voice-needed');
      return;
    }
    if (gen !== generation) return;

    const [first, ...rest] = passages;
    const utterances = await loadChapterUtterances(
      first.book,
      first.chapter,
      'opening',
      passageRange(first),
      0
    );
    if (gen !== generation) return;
    if (utterances.length === 0) {
      readingState.set('error');
      readingError.set('No text available for this reading.');
      return;
    }

    // Greek can be voiced by a model the user has not downloaded yet.
    const needed = utterances.find((u) => u.voiceId && u.voiceId !== voiceId)?.voiceId;
    if (needed && !(await isVoiceInstalled(needed))) {
      readingState.set('voice-needed');
      return;
    }
    if (gen !== generation) return;

    // Made ahead of time for an alarm set to a reading plan: used only when its
    // lines are exactly the ones the first passage starts with.
    const saved = await readSavedOpening();
    if (gen !== generation) return;
    const opening = saved && openingFits(saved, translationId, first.book, first.chapter, voiceId, utterances) ? saved : null;

    queue = utterances;
    renderCursor = 0;
    segments = [];
    segmentIndex = 0;
    tailBook = first.book;
    tailChapter = first.chapter;
    tailPassageIndex = 0;
    // Set last: stopReading() above cleared it, and nothing may extend the
    // queue before the first passage is actually in it.
    playlist = [...rest];
    lastVerseKey = '';
    if (opening) useOpening(opening, utterances);
    recomputeChapterOffsets(0);
    refreshChapterInfo(0, null);

    if (opening) {
      console.log(`🔊 Read Aloud starting the plan from the saved opening (${opening.seconds.toFixed(0)} s)`);
      kickFiller();
    } else {
      await bankToStart(gen, opts);
    }
    if (gen !== generation) return;

    await playSegment(gen);
  } catch (err: any) {
    if (gen !== generation) return;
    readingState.set('error');
    readingError.set(err?.message ?? 'Could not start reading.');
  }
}

/**
 * Begin reading plain text — a commentary chapter, a devotional.
 *
 * The same engine and the same voice as scripture: the voice check, the head
 * start, the stitching, pause and stop all work unchanged. It reads the one
 * passage and stops: no auto-advance and no sleep timer.
 *
 * Must be called from a user gesture, for the same reason as `startReading`.
 */
export async function startReadingText(passage: TextPassage): Promise<void> {
  unlockTtsAudio();

  stopReading();
  // A timer set for scripture is not this reading's; its controls are hidden
  // while text plays, so it could not be seen or cancelled.
  cancelSleepTimer();
  cancelOpening();
  const gen = ++generation;

  const settings = getTtsSettings();
  translation = '';
  voiceId = settings.voiceId;
  rate = settings.rate;
  greekPronunciation = settings.greekPronunciation;
  bilingualReading = settings.bilingualReading;

  textMode = true;
  readingSource.set({ kind: 'text', title: passage.title });
  readingState.set('starting');
  readingError.set('');

  try {
    if (!(await isVoiceInstalled(voiceId))) {
      readingState.set('voice-needed');
      return;
    }
    if (gen !== generation) return;

    const utterances = textUtterances(passage, 0, 0);
    if (utterances.length === 0) {
      readingState.set('error');
      readingError.set('There is nothing here to read aloud.');
      return;
    }

    queue = utterances;
    renderCursor = 0;
    segments = [];
    segmentIndex = 0;
    tailPassageIndex = 0;
    lastVerseKey = '';
    recomputeChapterOffsets(0);

    await bankToStart(gen);
    if (gen !== generation) return;

    await playSegment(gen);
  } catch (err: any) {
    if (gen !== generation) return;
    readingState.set('error');
    readingError.set(err?.message ?? 'Could not start reading.');
  }
}

export function pauseReading(): void {
  if (get(readingState) !== 'playing') return;
  getSharedTtsAudio().pause();
  readingState.set('paused');
  // A pause is free capacity — keep banking audio so resuming is instant.
  kickFiller();
}

export function resumeReading(): void {
  if (get(readingState) !== 'paused') return;
  // Still being made: it plays by itself when it is ready.
  if (priming()) {
    readingState.set('playing');
    return;
  }
  getSharedTtsAudio().play().then(
    () => readingState.set('playing'),
    () => {
      readingState.set('error');
      readingError.set('Playback blocked — press play again.');
    }
  );
}

export function togglePlayPause(): void {
  const state = get(readingState);
  if (state === 'playing') pauseReading();
  else if (state === 'paused') resumeReading();
}

/**
 * Find an utterance inside the segments already built.
 *
 * Searches from the first segment still held, not from the one playing, so
 * jumping *backwards* into the segment kept in reserve is a seek rather than a
 * regenerate.
 */
function locate(predicate: (u: Utterance) => boolean): { index: number; at: number } | null {
  for (let i = 0; i < segments.length; i++) {
    for (const mark of segments[i].marks) {
      if (predicate(mark.utterance)) return { index: i, at: mark.startSeconds };
    }
  }
  return null;
}

/**
 * Move to somewhere already buffered: just a seek, no database read and no
 * generation. That distinction is the whole point — the heavy path is exactly
 * what stalls when the screen is off.
 */
function seekTo(found: { index: number; at: number }): void {
  const gen = ++generation;
  endPrep();
  const audio = getSharedTtsAudio();

  // The element can still hold the last place while a jump's audio is made.
  if (found.index === segmentIndex && segments[found.index] === loadedSegment) {
    audio.currentTime = found.at;
    lastVerseKey = '';
    updatePositionFromClock();
    // Re-arm the handlers under the new generation.
    audio.onended = () => {
      if (gen !== generation) return;
      segmentIndex++;
      trimPlayed();
      kickFiller();
      void playSegment(gen);
    };
    kickFiller(); // bumping the generation stopped the old filler
    if (get(readingState) === 'paused') return;
    void audio.play();
    return;
  }

  segmentIndex = found.index;
  lastVerseKey = '';
  void playSegment(gen, found.at);
}

/** Jump within the chapter being read. */
export function jumpToVerse(verse: number): void {
  const position = get(readingPosition);
  if (!position) return;

  const found = locate(
    (u) => u.kind === 'verse' && u.verse === verse && u.book === position.book && u.chapter === position.chapter
  );
  if (found) {
    seekTo(found);
    return;
  }

  // Not rendered yet — re-plan from there. Same cost as starting fresh.
  const index = queue.findIndex(
    (u) => u.kind === 'verse' && u.verse === verse && u.book === position.book && u.chapter === position.chapter
  );
  if (index === -1) return;

  const gen = ++generation;
  renderCursor = index;
  segments = [];
  segmentIndex = 0;
  lastVerseKey = '';
  void playSegment(gen);
}

/** Skip to the next chapter — instant when it is already buffered. */
export function skipChapter(direction: 1 | -1): void {
  const position = get(readingPosition);
  if (!position) return;

  // Which passage is playing — the key everything else is measured against,
  // since a harmony day can hold the same chapter twice.
  const here = currentMark()?.utterance.passageIndex ?? 0;

  if (direction === -1) {
    // Back to the top of the current passage, like a music player's back button.
    const found = locate((u) => u.passageIndex === here);
    if (found) seekTo(found);
    return;
  }

  // The next passage is already planned when following a playlist, so skipping
  // is a seek within what has been queued rather than a guess at Bible order.
  const found = locate((u) => u.passageIndex === here + 1);
  if (found) {
    seekTo(found);
    return;
  }
  if (playlist) {
    // Not buffered yet. The filler is already working towards it; there is
    // nowhere useful to jump to, and restarting would throw the list away.
    return;
  }

  const next = nextChapterOf(position.book, position.chapter);
  if (!next) return;

  // Not buffered — this is the slow path, and the one that stalls with the
  // screen off. Unavoidable here, but the buffer usually makes it unnecessary.
  void startReading(translation, next.book, next.chapter);
}

/**
 * Plain text: back or forward one paragraph.
 *
 * Back restarts the paragraph being read once it is a few seconds in, and goes
 * to the one before only when it has just begun — the way a music player's back
 * button treats a song. Built the same way as `jumpToVerse`: a seek when the
 * paragraph is already rendered, a re-plan from there when it is not.
 */
export function skipParagraph(direction: 1 | -1): void {
  if (!textMode) return;
  const here = currentMark()?.utterance.paragraph;
  if (here === undefined) return;

  let target = here + direction;
  if (direction === -1) {
    // Measured from the paragraph's first piece. One that began in an earlier
    // segment has been playing a while, so it counts as well under way.
    const start = locate((u) => u.paragraph === here);
    const into = start && start.index === segmentIndex
      ? getSharedTtsAudio().currentTime - start.at
      : Infinity;
    if (into > 3) target = here;
  }
  if (target < 0) target = 0;

  const found = locate((u) => u.paragraph === target);
  if (found) {
    seekTo(found);
    return;
  }

  const index = queue.findIndex((u) => u.paragraph === target);
  if (index === -1) return;

  const gen = ++generation;
  renderCursor = index;
  segments = [];
  segmentIndex = 0;
  lastVerseKey = '';
  void playSegment(gen);
}

/** Stop, and release everything — nothing should linger in memory. */
export function stopReading(): void {
  generation++;
  backendReported = false;
  endPrep();
  holdGen = -1;

  swapping = true;
  const audio = getSharedTtsAudio();
  audio.onended = null;
  audio.onerror = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.volume = 1;
  releaseUrl();
  swapping = false;

  queue = [];
  segments = [];
  loadedSegment = null;
  renderCursor = 0;
  segmentIndex = 0;
  tailBook = '';
  tailChapter = 0;
  tailPassageIndex = 0;
  playlist = null;
  textMode = false;
  paragraphCount = 0;
  lastVerseKey = '';
  measuredChars = 0;
  measuredSeconds = 0;
  failedInARow = 0;
  heardVoices.clear();

  readingState.set('idle');
  readingError.set('');
  readingPosition.set(null);
  readingVerseList.set([]);
  verseCounter.set(null);
  chapterProgress.set(null);
  currentVerseWindow.set(null);
  ttsCurrentVerse.set(null);
  readingSource.set({ kind: 'bible' });
}

// ── keeping in step with the element ────────────────────────────────────────
// The phone, a headset button or another app can pause playback without going
// through us. Without these, the engine keeps believing it is playing and the
// lock-screen buttons end up wrong.

if (typeof window !== 'undefined') {
  const audio = getSharedTtsAudio();

  audio.addEventListener('timeupdate', () => {
    if (get(readingState) === 'playing') updatePositionFromClock();
  });

  // Both the cushion and the segment length change with the screen, so the
  // filler has to be woken to act on the new ones — going dark is the moment to
  // start banking deep, and coming back is the moment to ease off.
  document.addEventListener('visibilitychange', () => {
    const state = get(readingState);
    if (state === 'playing' || state === 'paused') kickFiller();
  });

  audio.addEventListener('pause', () => {
    if (swapping || holding() || audio.ended) return;
    if (get(readingState) === 'playing') readingState.set('paused');
  });

  audio.addEventListener('play', () => {
    if (swapping || holding()) return;
    if (get(readingState) === 'paused') readingState.set('playing');
  });

  const touched = () => (lastTouched = Date.now());
  for (const type of ['pointerdown', 'touchmove', 'wheel', 'scroll']) {
    window.addEventListener(type, touched, { passive: true, capture: true });
  }

  window.addEventListener('settingsUpdated', () => {
    if (get(readingState) === 'idle') return;
    const settings = getTtsSettings();

    // Speed can change mid-sentence; rendered audio is still valid.
    const faster = settings.rate > rate;
    rate = settings.rate;
    getSharedTtsAudio().playbackRate = rate;

    // A different voice invalidates everything banked — it would play back in
    // the old voice, which is worse than a short pause. Changing the Greek
    // pronunciation or turning bilingual on is the same problem: the banked
    // audio no longer matches what was asked for.
    if (settings.voiceId !== voiceId && (priming() || get(readingState) === 'starting')) {
      console.log('🔊 Read Aloud is loading again in the new voice');
      reloadInVoice(settings.voiceId);
    } else if (settings.voiceId !== voiceId) {
      console.log('🔊 Read Aloud stopped: the voice changed');
      stopReading();
    } else if (
      settings.greekPronunciation !== greekPronunciation ||
      settings.bilingualReading !== bilingualReading
    ) {
      console.log('🔊 Read Aloud stopped: the reading language changed');
      stopReading();
    } else if (faster) {
      void recheckAfterSpeedUp();
    }
  });
}

// ── sleep timer ─────────────────────────────────────────────────────────────

let lastStopNonce = get(sleepStopNonce);
sleepStopNonce.subscribe((nonce) => {
  if (nonce === lastStopNonce) return;
  lastStopNonce = nonce;
  if (get(readingState) !== 'idle') {
    console.log('🔊 Read Aloud stopped by the sleep timer');
    stopReading();
  }
});

// "End of chapter" has to interrupt mid-segment, because a segment can span the
// boundary. Recorded as a target and checked on the playback clock rather than
// with a nested subscription, which would stack up each time it was armed.
stopAtChapterEnd.subscribe((armed) => {
  if (!armed) {
    stopAfterChapter = null;
    return;
  }
  const position = get(readingPosition);
  stopAfterChapter = position ? { book: position.book, chapter: position.chapter } : null;
});

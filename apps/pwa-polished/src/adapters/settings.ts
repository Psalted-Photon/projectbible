/**
 * User Settings Management
 * 
 * Stores user preferences in localStorage
 */

import { getReaderFont } from '../lib/readerFonts';
import { dimTowardsBg, redLetterFor } from '../lib/themeColors';
import type { GreekPronunciation } from '../lib/tts/voices';

const SETTINGS_KEY = 'projectbible_settings';

export type InterlinearPreset = 'minimal' | 'study' | 'scholar' | 'custom';

/**
 * Interlinear display preferences for original-language (Greek/Hebrew) reading.
 * The original word is always shown; each other layer is independently toggleable.
 */
export interface InterlinearSettings {
  enabled: boolean;       // master on/off (only applies when a Greek/Hebrew translation is open)
  preset: InterlinearPreset;
  showGloss: boolean;     // English equivalent under each word
  showTranslit: boolean;  // transliteration / pronunciation
  showLemma: boolean;     // dictionary (lexical) form
  showStrongs: boolean;   // Strong's number
  showParsing: boolean;   // morphology / part-of-speech parsing
  showVerseEnglish: boolean; // the whole verse in English under each verse; not part of the presets, works with stacking off too
}

/**
 * Read Aloud (on-device TTS) preferences.
 * Voice files are downloaded once and stored on-device; see src/adapters/tts.ts.
 */
export interface TtsSettings {
  voiceId: string;      // installed Piper voice id (default en_US-lessac-medium)
  rate: number;         // playback speed multiplier (0.5–1.5, default 1.0)
  readHeadings: boolean; // speak section headings before their verse (default false)
  // The two follow-along effects are independent: either, both, or neither.
  highlightVerse: boolean; // tint the verse being read (default true)
  glowFollow: boolean;     // soft glow drifting along the words (default false)
  /**
   * How to read Greek aloud: 'modern' is the liturgical pronunciation used in
   * Greek churches, 'reconstructed' the Erasmian one taught in seminaries.
   * Only applies to original-language texts.
   */
  greekPronunciation: GreekPronunciation;
  /** Speak each verse in Greek, then in English. */
  bilingualReading: boolean;
}

/**
 * Wake alarm — a push notification at a set time that offers to read a
 * passage aloud. The schedule is mirrored to Supabase because the server is
 * what actually fires it; see src/lib/alarm/. In the Android app the phone
 * fires it instead (src/lib/android/alarms.ts).
 */
export interface WakeAlarmSettings {
  enabled: boolean;
  time: string;      // 'HH:MM', 24-hour, in the user's timezone
  days: number[];    // 0=Sunday … 6=Saturday; empty means every day
  /** What to read: pick up where you left off, a fixed chapter, or a reading plan's day. */
  source: 'continue' | 'chapter' | 'plan';
  book?: string;     // only when source === 'chapter'
  chapter?: number;  // only when source === 'chapter'
  /**
   * Only when source === 'plan': which plan (lib/readingPlans.ts). Alarms
   * saved before plans could be chosen have none and read the plan being read now.
   */
  planId?: string;
}

/**
 * Devotionals — which devotional the Verse of the Day link opens, which of the
 * day's readings to offer, and the reminder times. Reminders are mirrored to
 * Supabase the same way the wake alarm is, because the server is what sends them.
 */
export interface DevotionalReminderSettings {
  morningEnabled: boolean;
  morningTime: string; // 'HH:MM', 24-hour, in the user's timezone
  eveningEnabled: boolean;
  eveningTime: string;
}

export interface DevotionalSettings {
  /** The work the Verse of the Day link opens: 'spurgeon-me' | 'faiths-checkbook' | 'daily-light'. */
  mainWork: string;
  /** Morning only, evening only, or both (the one that fits the time of day). */
  slotMode: 'both' | 'morning' | 'evening';
  /** Spurgeon as he wrote it, or in plain modern English where that exists. */
  textMode: 'original' | 'modern';
  reminders: DevotionalReminderSettings;
}

/**
 * Custom theme — free choice of reader typeface, text color and background.
 *
 * Only the Bible reader's text area is affected; app chrome, buttons, book
 * category colors and highlight colors are deliberately untouched. Red
 * letter still overrides the text color when it is switched on.
 *
 * Both preset lists are capped at 10 by the UI. They are separate lists on
 * purpose — the colors that make good text are rarely the ones that make
 * good backgrounds.
 */
export interface CustomThemeSettings {
  /** Font id from lib/readerFonts.ts. '' means keep the per-translation font. */
  fontId: string;
  textColor: string;      // hex
  bgColor: string;        // hex
  textPresets: string[];  // saved swatches, max 10
  bgPresets: string[];    // saved swatches, max 10
}

/** Matches the dark theme, so switching to Custom changes nothing until edited. */
export const DEFAULT_CUSTOM_THEME: CustomThemeSettings = {
  fontId: '',
  textColor: '#e0e0e0',
  bgColor: '#1a1a1a',
  textPresets: [],
  bgPresets: [],
};

/** How many swatches each preset row holds. */
export const MAX_COLOR_PRESETS = 10;

/**
 * Notes / Journal writing-surface theme.
 *
 * Separate from the reader's CustomThemeSettings on purpose: these are two
 * more independent themes, so Notes can be blue-on-green while the Journal is
 * red-on-yellow and the reader is something else again.
 *
 * 'default' keeps the surface exactly as it shipped — the editor's CSS already
 * has a fallback for every variable, so the default mode sets nothing at all
 * rather than re-stating the same values and risking a drift.
 *
 * Color swatches are deliberately NOT stored here. Both surfaces share the
 * reader's textPresets/bgPresets lists, so a color saved in one place is
 * available in all three.
 */
export interface EditorThemeSettings {
  mode: 'default' | 'custom';
  /** Font id from lib/readerFonts.ts. '' means the surface's default face. */
  fontId: string;
  textColor: string; // hex
  bgColor: string;   // hex
}

/** Matches the editor's built-in look, so switching to Custom changes nothing until edited. */
export const DEFAULT_EDITOR_THEME: EditorThemeSettings = {
  mode: 'default',
  fontId: '',
  textColor: '#222222',
  bgColor: '#ffffff',
};

/** Which writing surface a theme belongs to. Sticky notes ride on 'notes'. */
export type EditorSurface = 'notes' | 'journal';

/**
 * Biblical-art gallery prefs.
 *
 * Per-device on purpose (not in SYNCED_KEYS): how big the previews are is an
 * ergonomic choice like font size, and a phone and a desktop rarely want the
 * same answer.
 */
export interface ArtSettings {
  /**
   * Edge length of a browse preview, in CSS pixels.
   * At the minimum the gallery stays a compact row list; larger values grow the
   * thumbnail and then switch to a tile grid. See ArtPane.
   */
  previewSize: number;
}

/** Smallest preview the gallery offers -- the layout it had before the slider. */
export const ART_PREVIEW_MIN = 52;
/** Largest preview; beyond this a tile stops being a preview. */
export const ART_PREVIEW_MAX = 240;
/** At or above this edge the row list becomes a tile grid. */
export const ART_GRID_THRESHOLD = 96;

export interface UserSettings {
  // Daily Driver defaults by testament + language family
  dailyDriverEnglishOT?: string; // e.g., 'kjv' or 'web'
  dailyDriverEnglishNT?: string; // e.g., 'kjv' or 'web'
  dailyDriverHebrewOT?: string;  // e.g., 'wlc'
  dailyDriverHebrewNT?: string;  // (rare) Hebrew NT packs if installed
  dailyDriverGreekOT?: string;   // e.g., 'lxx'
  dailyDriverGreekNT?: string;   // e.g., 'opengnt' / 'byz' / 'tr'

  // Back-compat (older settings)
  dailyDriverEnglish?: string;
  dailyDriverHebrew?: string;
  dailyDriverGreek?: string;
  
  // Display settings
  theme?: 'light' | 'dark' | 'auto' | 'sepia' | 'custom';
  customTheme?: CustomThemeSettings; // Reader font + colors, only used when theme === 'custom'
  notesTheme?: EditorThemeSettings;   // Notes writing surface (sticky notes follow it)
  journalTheme?: EditorThemeSettings; // Journal writing surface
  cardLooks?: SavedCardLook[]; // Share-card looks saved by name (synced)
  // How By Heart's games are played: how blurry the covers are or black boxes,
  // and whether the reference is said. Tastes, so they follow the account, as
  // do Sword Drill's top scores. drillBest is the one number older builds kept:
  // it only counts until the first list is saved. See lib/byHeart/game.ts.
  byHeartGame?: {
    blur?: number;
    cover?: 'wordblur' | 'box';
    reference?: 'off' | 'start' | 'end' | 'both';
    drillTop?: Array<{ right: number; percent?: number; date?: string }>;
    drillBest?: number;
    howSeen?: string[]; // The ways whose how-it-works card has been read.
  };
  // The Reading Plan window: whose minutes to show, your words a minute from
  // the speed test, and how a plan is drawn. The speed is yours, not the
  // device's, so all three follow the account (synced).
  readingPlan?: {
    pace?: 'aloud' | 'silent' | 'mine';
    words?: number;
    layout?: 'line' | 'quarter' | 'month';
  };
  // Silent study chosen on this device, which may be the one with no mic.
  byHeartSilent?: boolean;
  highlightNames?: Record<string, string>; // Names given to Highlights categories, by category key (synced)
  // The Connections window's sets and saved views (synced). Kept loose here and
  // checked by lib/connections/sets.ts on read, like cardLooks.
  connectionSets?: Array<Record<string, unknown>>;
  connectionViews?: Array<Record<string, unknown>>;
  connectionsBackground?: 'black' | 'cream'; // The Connections picture's own background, whatever the theme (synced, default black)
  bubbleGround?: 'dark' | 'light'; // Black or cream behind the Bubbles and the book word clouds; unset follows the reader theme (synced)
  connectionsStrip?: boolean; // The whole-Bible line of arcs under each chapter title, when the Connections pack is installed (synced, default true)
  englishCompanion?: boolean; // The same verse in English under Greek and Hebrew previews; one switch for every place it shows (synced, default true)
  highlightMeanings?: boolean; // Highlight popup shows what each color and line means (per-device, default false)
  // Whether each surface's formatting toolbar is slid up out of the way.
  // Per-device on purpose (not in SYNCED_KEYS) — an ergonomic choice like font
  // size, and a phone and a desktop rarely want the same answer.
  notesBarHidden?: boolean;   // shared by the Notes pane and verse sticky notes
  journalBarHidden?: boolean;
  fontSize?: number; // Base font size in pixels (default 15)
  lineSpacing?: number; // Line height multiplier (default 1.5)
  verseLayout?: 'one-per-line' | 'paragraph' | 'paragraph-no-verse-numbers'; // Verse layout mode
  wordWrap?: boolean; // Enable/disable word wrapping (default true)
  showSectionHeadings?: boolean; // Show pericope/section headings between verses (default true)
  showArt?: boolean; // Show in-text art icons on scenes that have paintings (default true)
  showRedLetter?: boolean; // Show Jesus' words in red (default true)
  showPlaceMarkers?: boolean; // Dotted underline under multi-word place names (default false; needs ISBE pack)
  showSoloMarking?: boolean; // Mark the passages only one Gospel carries (default true)
  showOtQuotes?: boolean; // Mark NT verses that quote or allude to the OT (default true)
  // Which menu a tapped word opens. 'radial' is a ring around the word, so the
  // word itself stays readable; 'classic' is the older popup above or below it.
  selectionMenu?: 'classic' | 'radial'; // default 'radial'
  // What tapping a breadcrumb does with the crumbs after it. 'auto' drops them,
  // as a tap always used to; 'manual' keeps them, faded, to go forward again.
  crumbTap?: 'auto' | 'manual'; // default 'auto' (synced)
  // The navbar's book dropdown as one top-to-bottom list on every screen, the
  // way upright phones always show it, instead of OT and NT side by side.
  bookListOneColumn?: boolean; // default false (synced)
  themedTitles?: boolean; // Theme-colored 3D shadow on reader titles/headings (default true)
  measureUnits?: 'us' | 'metric'; // What a tapped cubit or shekel is converted into (default 'us', synced)
  interlinear?: InterlinearSettings; // Interlinear view prefs for Greek/Hebrew (default: disabled, gloss-only)
  tts?: TtsSettings; // Read Aloud (on-device TTS) prefs
  art?: ArtSettings; // Biblical-art gallery prefs (preview size)
  wakeAlarm?: WakeAlarmSettings; // Wake alarm push schedule (needs internet at the set time)
  devotionals?: DevotionalSettings; // Devotionals tab: main work, morning/evening, reminder times (synced)
  allowRotation?: boolean; // Allow screen to rotate to landscape (default false = portrait locked)
  // Android app on a folding phone: closing a Flip with the app open reopens it
  // on the front screen (lib/frontScreen.ts). Per-device; unset means on.
  frontScreenJump?: boolean;
  autoCheckUpdates?: boolean; // Automatically check for updates on app open (default true)
  // Pin the navigation bar so it stops hiding itself as you scroll down.
  // Per-device for the same reason as the editor bars above — a phone wants the
  // reading space back, a desktop usually does not care.
  navBarPinned?: boolean; // default false = hides on scroll as before
  // The time and date tucked into the sloped shoulders either side of the bar's
  // open middle. Per-device like the pin above: it is chrome, and what reads as
  // a nice detail on a desktop can be clutter on a small phone.
  navBarClock?: boolean; // default true
  // How big the bars, window headers and tab strips are drawn. Per-device like
  // the two above. See lib/barSize.ts.
  navBarSize?: 'small' | 'normal' | 'large'; // default 'normal'
  // How much the app moves: follow the device's own reduce-motion switch, a
  // short fade in place of every movement, or none at all. Per-device like Bar
  // size. See lib/motion.ts.
  motion?: 'system' | 'reduced' | 'off'; // default 'system'
  // The notification dot's size and color. Per-device like Bar size. See
  // lib/notifyDot.ts.
  notifyDotSize?: 'small' | 'normal' | 'large'; // default 'normal'
  notifyDotColor?: 'accent' | 'red' | 'orange' | 'gold' | 'green' | 'white'; // default 'accent'
  // Where the floating Read Aloud player was dragged to, in pixels from the
  // top-left of the screen. Per-device: a spot on a phone means nothing on a
  // desktop. Unset puts it bottom-right.
  ttsPlayerPos?: { x: number; y: number };
  // The Bible's Read Aloud player was pulled out of the navbar into a pill of
  // its own, so the next reading shows it floating too. See lib/tts/playerDock.ts.
  bibleTtsFloating?: boolean; // default false = in the navbar
  // Where that pill was left. Kept apart from ttsPlayerPos so the two players
  // each remember their own spot. Per-device, unset puts it bottom-right.
  bibleTtsPlayerPos?: { x: number; y: number };
  // Voice Control's floating mic button is showing. Per-device: a phone has a
  // mic, a desktop may not. See lib/voice/holdToTalk.ts.
  micButton?: boolean; // default false
  // Where the mic button was left. Per-device, unset puts it bottom-right.
  micButtonPos?: { x: number; y: number };
  // How big the mic button is drawn, on top of Bar size. Per-device like the
  // switch. See lib/voice/holdToTalk.ts.
  micButtonSize?: 'small' | 'normal' | 'large'; // default 'normal'
  // Which side of the mic button its drag dots are on. Per-device.
  micButtonGrip?: 'left' | 'right' | 'top' | 'bottom'; // default 'left'
  // How Notes records: 'speech' (about 15 MB an hour) or 'music' (about 58 MB
  // an hour, without the speech clean-up that flattens singing). Per-device,
  // the way the mic is. See lib/recorder/recorder.ts.
  recordQuality?: 'speech' | 'music'; // default 'speech'
  // Where the recording pill was left. Per-device, unset puts it top-right.
  recorderPos?: { x: number; y: number };

  // Clock / timezone
  // IANA timezone name (e.g. 'America/Chicago'). Defaults to browser-detected
  // timezone. Used by clockStore.localDateStr() for all date comparisons.
  timezone?: string;
}

function normalizeSettings(raw: UserSettings): UserSettings {
  // Migrate older 3-field settings into the new OT/NT model.
  const out: UserSettings = { ...raw };

  // Only into a pair that was never set: "" is Not set, chosen on purpose,
  // and must not be refilled from the old value.
  if (out.dailyDriverEnglishOT === undefined && out.dailyDriverEnglish) out.dailyDriverEnglishOT = out.dailyDriverEnglish;
  if (out.dailyDriverEnglishNT === undefined && out.dailyDriverEnglish) out.dailyDriverEnglishNT = out.dailyDriverEnglish;

  if (!out.dailyDriverHebrewOT && out.dailyDriverHebrew) out.dailyDriverHebrewOT = out.dailyDriverHebrew;
  if (!out.dailyDriverGreekNT && out.dailyDriverGreek) out.dailyDriverGreekNT = out.dailyDriverGreek;

  // Reasonable defaults if nothing is set (kept minimal)
  return out;
}

/**
 * Get all user settings
 */
export function getSettings(): UserSettings {
  const stored = localStorage.getItem(SETTINGS_KEY);
  if (stored) {
    try {
      return normalizeSettings(JSON.parse(stored));
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Hook invoked after every settings write so the sync layer can push the
 * synced subset to Supabase. Registered by lib/sync/settingsSync at startup.
 */
type SettingsChangeHook = () => void;
let settingsChangeHook: SettingsChangeHook | null = null;
export function registerSettingsChangeHook(fn: SettingsChangeHook): void {
  settingsChangeHook = fn;
}

/**
 * Update user settings (merges with existing)
 */
export function updateSettings(updates: Partial<UserSettings>): void {
  const current = getSettings();
  const updated = { ...current, ...updates };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
  try {
    settingsChangeHook?.();
  } catch (err) {
    console.error('[Settings] change hook error:', err);
  }
}

export function resolveTheme(theme: UserSettings['theme']): 'light' | 'dark' | 'sepia' | 'custom' {
  if (theme === 'auto') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'dark';
  }
  return theme || 'dark';
}

/**
 * Resolve custom theme settings with defaults applied.
 * Safe to call when nothing has been saved yet.
 */
export function getCustomThemeSettings(): CustomThemeSettings {
  const s = getSettings().customTheme;
  return {
    fontId: s?.fontId ?? DEFAULT_CUSTOM_THEME.fontId,
    textColor: s?.textColor || DEFAULT_CUSTOM_THEME.textColor,
    bgColor: s?.bgColor || DEFAULT_CUSTOM_THEME.bgColor,
    textPresets: s?.textPresets ?? [],
    bgPresets: s?.bgPresets ?? [],
  };
}

/** Persist custom theme settings (merges with existing settings object). */
export function updateCustomThemeSettings(updates: Partial<CustomThemeSettings>): void {
  const current = getCustomThemeSettings();
  updateSettings({ customTheme: { ...current, ...updates } });
}

/** Which settings key holds each surface's theme. */
const EDITOR_THEME_KEY: Record<EditorSurface, 'notesTheme' | 'journalTheme'> = {
  notes: 'notesTheme',
  journal: 'journalTheme',
};

/**
 * Resolve a writing surface's theme with defaults applied.
 * Safe to call when nothing has been saved yet.
 */
export function getEditorTheme(surface: EditorSurface): EditorThemeSettings {
  const s = getSettings()[EDITOR_THEME_KEY[surface]];
  return {
    mode: s?.mode === 'custom' ? 'custom' : 'default',
    fontId: s?.fontId ?? DEFAULT_EDITOR_THEME.fontId,
    textColor: s?.textColor || DEFAULT_EDITOR_THEME.textColor,
    bgColor: s?.bgColor || DEFAULT_EDITOR_THEME.bgColor,
  };
}

/** Persist a writing surface's theme (merges with what is already stored). */
export function updateEditorTheme(surface: EditorSurface, updates: Partial<EditorThemeSettings>): void {
  const current = getEditorTheme(surface);
  updateSettings({ [EDITOR_THEME_KEY[surface]]: { ...current, ...updates } });
}

/**
 * A share-card look saved by name. The style is kept loose here and checked
 * by lib/shareCard's sanitizeStyle on use: a look synced from a newer build
 * may carry fields this one has never heard of, and must still apply.
 */
export interface SavedCardLook {
  id: string;
  name: string;
  style: Record<string, unknown>;
}

export const MAX_CARD_LOOKS = 12;

export function getCardLooks(): SavedCardLook[] {
  const list = getSettings().cardLooks;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (l) => l && typeof l.id === 'string' && typeof l.name === 'string' && l.style && typeof l.style === 'object',
  );
}

export function setCardLooks(looks: SavedCardLook[]): void {
  updateSettings({ cardLooks: looks.slice(0, MAX_CARD_LOOKS) });
}

/**
 * Names the user has given to Highlights categories (text colors, dashed
 * underline), keyed by the category key from lib/highlightCategories.
 */
export function getHighlightNames(): Record<string, string> {
  const names = getSettings().highlightNames;
  return names && typeof names === 'object' ? names : {};
}

/** Name a category, or pass an empty name to go back to its plain label. */
export function setHighlightName(key: string, name: string): void {
  const names = { ...getHighlightNames() };
  const trimmed = name.trim();
  if (trimmed) names[key] = trimmed;
  else delete names[key];
  updateSettings({ highlightNames: names });
}

/** Which settings key holds each surface's toolbar-hidden flag. */
const EDITOR_BAR_KEY: Record<EditorSurface, 'notesBarHidden' | 'journalBarHidden'> = {
  notes: 'notesBarHidden',
  journal: 'journalBarHidden',
};

/** Is this surface's formatting toolbar currently slid away? Defaults to showing. */
export function getEditorBarHidden(surface: EditorSurface): boolean {
  return getSettings()[EDITOR_BAR_KEY[surface]] ?? false;
}

/** Remember whether this surface's toolbar is slid away. */
export function setEditorBarHidden(surface: EditorSurface, hidden: boolean): void {
  updateSettings({ [EDITOR_BAR_KEY[surface]]: hidden });
}

/** Is the navigation bar pinned down? Defaults to hiding on scroll as before. */
export function getNavBarPinned(): boolean {
  return getSettings().navBarPinned ?? false;
}

/** Remember whether the navigation bar is pinned down. */
export function setNavBarPinned(pinned: boolean): void {
  updateSettings({ navBarPinned: pinned });
}

/** Where the floating Read Aloud player sits, or null for its default spot. */
export function getTtsPlayerPos(): { x: number; y: number } | null {
  return getSettings().ttsPlayerPos ?? null;
}

/** Remember where the floating Read Aloud player was dragged to. */
export function setTtsPlayerPos(pos: { x: number; y: number }): void {
  updateSettings({ ttsPlayerPos: pos });
}

/** Was the Bible player last left floating rather than in the navbar? */
export function getBibleTtsFloating(): boolean {
  return getSettings().bibleTtsFloating ?? false;
}

/** Remember whether the Bible player floats. */
export function setBibleTtsFloating(floating: boolean): void {
  updateSettings({ bibleTtsFloating: floating });
}

/** Where the floating Bible player sits, or null for its default spot. */
export function getBibleTtsPlayerPos(): { x: number; y: number } | null {
  return getSettings().bibleTtsPlayerPos ?? null;
}

/** Remember where the floating Bible player was dragged to. */
export function setBibleTtsPlayerPos(pos: { x: number; y: number }): void {
  updateSettings({ bibleTtsPlayerPos: pos });
}

/** Where the Voice Control mic button sits, or null for its default spot. */
export function getMicButtonPos(): { x: number; y: number } | null {
  return getSettings().micButtonPos ?? null;
}

/** Remember where the mic button was dragged to. */
export function setMicButtonPos(pos: { x: number; y: number }): void {
  updateSettings({ micButtonPos: pos });
}

/** Where the recording pill sits, or null for its default spot. */
export function getRecorderPos(): { x: number; y: number } | null {
  return getSettings().recorderPos ?? null;
}

/** Remember where the recording pill was dragged to. */
export function setRecorderPos(pos: { x: number; y: number }): void {
  updateSettings({ recorderPos: pos });
}

/** Is the shoulder clock showing? Defaults to on. */
export function getNavBarClock(): boolean {
  return getSettings().navBarClock !== false;
}

/** Is the book dropdown one column on every screen? Defaults to off. */
export function getBookListOneColumn(): boolean {
  return getSettings().bookListOneColumn === true;
}

/**
 * Push the custom theme onto :root as CSS variables, or clear them.
 *
 * Exported so the settings pane can live-preview without saving first. Every
 * variable is read with a fallback in the reader's CSS, so clearing them
 * returns the reader to its original hardcoded values exactly — that is what
 * keeps Dark, Light and Sepia byte-identical to how they looked before this
 * feature existed.
 */
export function applyCustomThemeVars(custom: CustomThemeSettings | null): void {
  const root = document.documentElement.style;
  const VARS = [
    '--reader-font', '--reader-font-scale', '--reader-lead-scale',
    '--reader-bg', '--reader-text', '--reader-text-dim', '--reader-text-dimmer',
    '--reader-rule', '--reader-red',
  ];

  if (!custom) {
    for (const v of VARS) root.removeProperty(v);
    document.body.classList.remove('custom-font');
    return;
  }

  const font = getReaderFont(custom.fontId);
  // body.custom-font gates the typeface rules in BibleReader. It is only set
  // when a face is actually chosen — "match translation" (and an unknown id
  // arriving from a newer deploy) must leave the per-translation fonts alone,
  // and those rules would otherwise win on specificity and flatten them.
  document.body.classList.toggle('custom-font', !!font);
  if (font) {
    root.setProperty('--reader-font', font.stack);
    root.setProperty('--reader-font-scale', String(font.scale));
    root.setProperty('--reader-lead-scale', String(font.lead));
  } else {
    root.removeProperty('--reader-font');
    root.setProperty('--reader-font-scale', '1');
    root.setProperty('--reader-lead-scale', '1');
  }

  const { textColor: text, bgColor: bg } = custom;
  root.setProperty('--reader-bg', bg);
  root.setProperty('--reader-text', text);
  root.setProperty('--reader-text-dim', dimTowardsBg(text, bg, 0.18));
  root.setProperty('--reader-text-dimmer', dimTowardsBg(text, bg, 0.38));
  // Divider rules under chapter titles and section headings. Hardcoded #444 is
  // near-invisible on the dark theme but reads as a heavy black line on a pale
  // custom background, so it has to be derived too — mostly background, with
  // just enough text mixed in to register.
  root.setProperty('--reader-rule', dimTowardsBg(text, bg, 0.72));
  root.setProperty('--reader-red', redLetterFor(bg));
}

export function applyTheme(theme: UserSettings['theme']): void {
  const resolved = resolveTheme(theme);
  document.body.classList.remove('dark-theme', 'light-theme', 'sepia-theme', 'custom-theme');
  if (resolved === 'dark') {
    document.body.classList.add('dark-theme');
  } else if (resolved === 'sepia') {
    document.body.classList.add('sepia-theme');
  } else if (resolved === 'custom') {
    document.body.classList.add('custom-theme');
  } else {
    document.body.classList.add('light-theme');
  }
  applyCustomThemeVars(resolved === 'custom' ? getCustomThemeSettings() : null);
}

/**
 * Get daily driver translation for a specific language/testament
 * Returns the best translation for cross-references based on book
 */
export function getDailyDriverFor(book: string): string | undefined {
  const settings = getSettings();
  
  // Determine testament/language
  const otBooks = [
    'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth',
    '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles',
    'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon',
    'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel',
    'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah',
    'Haggai', 'Zechariah', 'Malachi'
  ];
  
  if (otBooks.includes(book)) {
    // OT - prefer Hebrew OT, then Greek OT (LXX), then English OT
    return settings.dailyDriverHebrewOT || settings.dailyDriverGreekOT || settings.dailyDriverEnglishOT || settings.dailyDriverEnglish || 'kjv';
  } else {
    // NT - prefer Greek NT, then Hebrew NT (if any), then English NT
    return settings.dailyDriverGreekNT || settings.dailyDriverHebrewNT || settings.dailyDriverEnglishNT || settings.dailyDriverEnglish || 'kjv';
  }
}

/**
 * Get the primary daily driver (English if set, otherwise first available)
 */
export function getPrimaryDailyDriver(): string | undefined {
  const settings = getSettings();
  // Prefer an OT-capable English daily driver since the UI initializes at Genesis.
  return (
    settings.dailyDriverEnglishOT ||
    settings.dailyDriverEnglishNT ||
    settings.dailyDriverGreekOT ||
    settings.dailyDriverGreekNT ||
    settings.dailyDriverHebrewOT ||
    settings.dailyDriverHebrewNT ||
    settings.dailyDriverEnglish ||
    settings.dailyDriverGreek ||
    settings.dailyDriverHebrew
  );
}

/** Layer combinations for each named interlinear preset (the gloss is always on). */
export const INTERLINEAR_PRESETS: Record<
  Exclude<InterlinearPreset, 'custom'>,
  Pick<InterlinearSettings, 'showGloss' | 'showTranslit' | 'showLemma' | 'showStrongs' | 'showParsing'>
> = {
  minimal: { showGloss: true, showTranslit: false, showLemma: false, showStrongs: false, showParsing: false },
  study:   { showGloss: true, showTranslit: false, showLemma: false, showStrongs: true,  showParsing: false },
  scholar: { showGloss: true, showTranslit: true,  showLemma: true,  showStrongs: true,  showParsing: true },
};

/**
 * Resolve interlinear settings with defaults applied (disabled, gloss-only).
 * Safe to call when nothing has been saved yet.
 */
export function getInterlinearSettings(): InterlinearSettings {
  const s = getSettings().interlinear;
  return {
    enabled: s?.enabled ?? false,
    preset: s?.preset ?? 'minimal',
    showGloss: s?.showGloss ?? true,
    showTranslit: s?.showTranslit ?? false,
    showLemma: s?.showLemma ?? false,
    showStrongs: s?.showStrongs ?? false,
    showParsing: s?.showParsing ?? false,
    showVerseEnglish: s?.showVerseEnglish ?? false,
  };
}

/** Persist interlinear settings (merges with existing settings object). */
export function updateInterlinearSettings(updates: Partial<InterlinearSettings>): void {
  const current = getInterlinearSettings();
  updateSettings({ interlinear: { ...current, ...updates } });
}

/**
 * Resolve Read Aloud settings with defaults applied.
 * Safe to call when nothing has been saved yet.
 */
export function getTtsSettings(): TtsSettings {
  const s = getSettings().tts;
  return {
    voiceId: s?.voiceId ?? 'en_US-lessac-medium',
    rate: s?.rate ?? 1.0,
    readHeadings: s?.readHeadings ?? false,
    highlightVerse: s?.highlightVerse ?? true,
    glowFollow: s?.glowFollow ?? false,
    greekPronunciation: s?.greekPronunciation ?? 'modern',
    bilingualReading: s?.bilingualReading ?? false,
  };
}

/** Persist Read Aloud settings (merges with existing settings object). */
export function updateTtsSettings(updates: Partial<TtsSettings>): void {
  const current = getTtsSettings();
  updateSettings({ tts: { ...current, ...updates } });
}

/**
 * Resolve art gallery settings with defaults applied.
 * Defaults to the smallest preview, which is the layout the pane had before
 * the slider existed -- so upgrading changes nothing until it is touched.
 */
export function getArtSettings(): ArtSettings {
  const s = getSettings().art;
  const size = s?.previewSize ?? ART_PREVIEW_MIN;
  return {
    previewSize: Math.min(ART_PREVIEW_MAX, Math.max(ART_PREVIEW_MIN, size)),
  };
}

/** Persist art gallery settings (merges with existing settings object). */
export function updateArtSettings(updates: Partial<ArtSettings>): void {
  const current = getArtSettings();
  updateSettings({ art: { ...current, ...updates } });
}

/**
 * Resolve wake alarm settings with defaults applied (off, 6:00 AM every day,
 * continuing from wherever you last read).
 */
export function getWakeAlarmSettings(): WakeAlarmSettings {
  const s = getSettings().wakeAlarm;
  return {
    enabled: s?.enabled ?? false,
    time: s?.time ?? '06:00',
    days: s?.days ?? [],
    source: s?.source ?? 'continue',
    book: s?.book,
    chapter: s?.chapter,
    planId: s?.planId,
  };
}

/** Persist wake alarm settings (merges with existing settings object). */
export function updateWakeAlarmSettings(updates: Partial<WakeAlarmSettings>): void {
  const current = getWakeAlarmSettings();
  updateSettings({ wakeAlarm: { ...current, ...updates } });
}

/** Devotional settings with defaults: Morning and Evening, both readings, the original text, reminders off. */
export function getDevotionalSettings(): DevotionalSettings {
  const s = getSettings().devotionals;
  return {
    mainWork: s?.mainWork ?? 'spurgeon-me',
    slotMode: s?.slotMode ?? 'both',
    textMode: s?.textMode ?? 'original',
    reminders: {
      morningEnabled: s?.reminders?.morningEnabled ?? false,
      morningTime: s?.reminders?.morningTime ?? '07:00',
      eveningEnabled: s?.reminders?.eveningEnabled ?? false,
      eveningTime: s?.reminders?.eveningTime ?? '20:00',
    },
  };
}

/** Persist devotional settings (merges with what is there, reminders included). */
export function updateDevotionalSettings(
  updates: Partial<Omit<DevotionalSettings, 'reminders'>> & { reminders?: Partial<DevotionalReminderSettings> },
): DevotionalSettings {
  const current = getDevotionalSettings();
  const next: DevotionalSettings = {
    ...current,
    ...updates,
    reminders: { ...current.reminders, ...(updates.reminders ?? {}) },
  };
  updateSettings({ devotionals: next });
  return next;
}

/**
 * The timezone the alarm should fire in — the explicit setting when the user
 * picked one, otherwise whatever this device reports.
 */
export function getEffectiveTimezone(): string {
  return getSettings().timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/**
 * Clear all settings
 */
export function clearSettings(): void {
  localStorage.removeItem(SETTINGS_KEY);
}

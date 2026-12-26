/**
 * TTS adapter — main-thread client for the Piper TTS worker.
 *
 * All synthesis runs in ttsWorker.ts (see src/lib/tts/). This module owns:
 *  - the worker lifecycle + id-correlated request/response bookkeeping
 *  - the single shared HTMLAudioElement used for all TTS playback
 *    (iOS only allows continued playback on an element that a user tap
 *    started, so every verse/chapter reuses this one element)
 */

import {
  TTS_VOICES,
  KOKORO_VOICES,
  GREEK_VOICE_ID,
  resolveVoiceSource,
  resolveGreekRoute,
  voiceEngine,
  type TtsVoiceInfo,
  type TtsProgress,
  type TtsSource,
  type SpeechRoute,
  type TtsEngine,
} from '../lib/tts/voices.js';
import { HEBREW_VOICE_ID, HEBREW_WORD_PACE } from '../lib/tts/hebrewSounds.js';
import { respellNames } from '../lib/tts/pronunciations.js';
import { get, writable } from 'svelte/store';
import { getTtsSettings, updateTtsSettings } from './settings.js';
import { IS_ANDROID_APP } from '../lib/platform';

export { TTS_VOICES, KOKORO_VOICES, GREEK_VOICE_ID, HEBREW_VOICE_ID };
export type { TtsVoiceInfo, TtsProgress, SpeechRoute };

export const DEFAULT_TTS_VOICE = 'en_US-lessac-medium';

/** Which voice and pronunciation to use for Greek right now. */
export function greekSpeechRoute(): SpeechRoute {
  return resolveGreekRoute(getTtsSettings().greekPronunciation);
}

/** Output rate of a voice, for deciding whether two clips can share a segment. */
export function voiceSampleRate(voiceId: string): number {
  return getVoiceInfo(voiceId)?.sampleRate ?? 22050;
}

// ─── custom voice registry (localStorage) ───────────────────────────────────
// User-added voices (from a local file or a hosted URL). Persisted separately
// from the built-in catalog so they survive reloads and appear everywhere the
// built-in voices do.

const CUSTOM_VOICES_KEY = 'projectbible_tts_custom_voices';

export function getCustomVoices(): TtsVoiceInfo[] {
  try {
    const raw = localStorage.getItem(CUSTOM_VOICES_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    // Voices registered before language/rate/engine were tracked: assume the
    // common case. Every voice installed from a file is a Piper one — that flow
    // has never accepted anything else — so the engine default is safe.
    return list.map((v: Partial<TtsVoiceInfo>) => ({
      ...v,
      lang: v.lang ?? 'en',
      sampleRate: v.sampleRate ?? 22050,
      engine: v.engine ?? 'piper',
    })) as TtsVoiceInfo[];
  } catch {
    return [];
  }
}

function saveCustomVoices(list: TtsVoiceInfo[]): void {
  localStorage.setItem(CUSTOM_VOICES_KEY, JSON.stringify(list));
}

export function registerCustomVoice(info: TtsVoiceInfo): void {
  const list = getCustomVoices().filter((v) => v.id !== info.id);
  list.push({ ...info, custom: true });
  saveCustomVoices(list);
}

function unregisterCustomVoice(id: string): void {
  saveCustomVoices(getCustomVoices().filter((v) => v.id !== id));
}

/**
 * Every voice the app knows about, whether or not this device can run it.
 *
 * Lookups by id must always succeed — a voice already installed on a device
 * that later loses graphics-chip support still has to resolve, or removing it
 * becomes impossible. Use getSelectableVoices() for anything the user picks from.
 */
export function getAllVoices(): TtsVoiceInfo[] {
  return [...TTS_VOICES, ...KOKORO_VOICES, ...getCustomVoices()];
}

// ─── can this device run the natural voices? ────────────────────────────────
// Kokoro on the main processor manages about 0.55x realtime — slower than
// playback, so it can never keep up. Rather than let someone download 310 MB
// and discover it stutters, the voices are simply not offered without a usable
// graphics chip.

let graphicsChip: boolean | null = null;

/**
 * Whether a graphics chip is present at all. Cheap, and all we can know before
 * the 310 MB model exists — see kokoroGraphicsChipWorks() for the real answer.
 */
export async function canUseGraphicsChip(): Promise<boolean> {
  if (graphicsChip !== null) return graphicsChip;
  try {
    const gpu = (navigator as any).gpu;
    graphicsChip = gpu ? !!(await gpu.requestAdapter()) : false;
  } catch {
    graphicsChip = false;
  }
  return graphicsChip;
}

/**
 * Which chip Kokoro actually ended up on, and why if it is the slow one.
 * `chip` is null before anything has been synthesized.
 */
export function kokoroBackend(): Promise<{ chip: 'webgpu' | 'wasm' | null; reason: string | null }> {
  return call('kokoroBackend');
}

/**
 * The honest version of canUseGraphicsChip: asks the runtime to build a session
 * rather than asking the browser whether an adapter exists. Returns null when it
 * cannot tell yet, which is the case until the model is downloaded.
 */
export function kokoroGraphicsChipWorks(): Promise<boolean | null> {
  return call('probeGraphicsChip');
}

/**
 * Voices to offer the user: everything, minus the ones this device cannot run
 * well. Already-installed voices are kept regardless, so nothing a user has
 * becomes invisible and therefore unremovable.
 */
export async function getSelectableVoices(): Promise<TtsVoiceInfo[]> {
  const all = getAllVoices();
  if (await canUseGraphicsChip()) return all;
  const installed = await storedVoices().catch(() => [] as string[]);
  return all.filter((v) => voiceEngine(v) !== 'kokoro' || installed.includes(v.id));
}

export function getVoiceInfo(id: string): TtsVoiceInfo | undefined {
  return getAllVoices().find((v) => v.id === id);
}

/** A natural voice: it runs on the graphics chip, which the screen is drawn with too. */
export function voiceUsesGraphicsChip(id: string): boolean {
  return engineOf(id) === 'kokoro';
}

/** True when a voice has a remote source (built-in or hosted) it can (re)download from. */
export function voiceIsDownloadable(info: TtsVoiceInfo): boolean {
  return resolveVoiceSource(info) !== null;
}

/** Turn "My Voice.onnx" into a safe, stable voice id. */
export function voiceIdFromFilename(filename: string): string {
  return filename
    .replace(/\.onnx$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || `voice-${Date.now()}`;
}

type Pending = {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: TtsProgress) => void;
  timer?: ReturnType<typeof setTimeout>;
  /** A download: never cut short by a stuck voice job's restart. */
  download?: boolean;
};

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

// Downloads get no timeout; synthesis does. A line takes a second or two and
// the first one also loads the voice, well inside this; a stuck one restarts
// the worker (see call).
const SYNTH_TIMEOUT_MS = 60_000;

export function isTtsSupported(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !!navigator.storage?.getDirectory
  );
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../lib/tts/ttsWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event) => {
    const { id, ok, result, error, code, progress, stack } = event.data ?? {};
    const entry = pending.get(id);
    if (!entry) return;
    if (progress) {
      entry.onProgress?.(progress);
      return;
    }
    pending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    if (ok) {
      entry.resolve(result);
    } else {
      // Truthiness, not nullishness: an empty string here is exactly the case
      // that used to surface as an unreadable `Error {}`.
      const err = new Error(error || 'TTS worker failed without a message');
      (err as any).code = code;
      if (stack) (err as any).workerStack = stack;
      console.error('[TTS] worker error:', error || '(empty)', stack || '');
      entry.reject(err);
    }
  };
  worker.onerror = (event) => {
    console.error('[TTS] Worker crashed:', event.message);
    restartWorker(`TTS worker crashed: ${event.message}`);
  };
  return worker;
}

/** Throw the worker away, failing everything it still owed; the next call starts a fresh one. */
function restartWorker(reason: string): void {
  for (const [id, entry] of pending) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.reject(new Error(reason));
    pending.delete(id);
  }
  worker?.terminate();
  worker = null;
}

function call<T>(
  action: string,
  payload?: Record<string, unknown>,
  opts?: { onProgress?: (p: TtsProgress) => void; timeoutMs?: number; transfer?: Transferable[] }
): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const entry: Pending = { resolve, reject, onProgress: opts?.onProgress, download: action === 'download' };
    if (opts?.timeoutMs) {
      entry.timer = setTimeout(() => {
        pending.delete(id);
        const why = `TTS ${action} timed out after ${opts.timeoutMs}ms`;
        reject(new Error(why));
        // The worker does one voice job at a time, so a job that never comes
        // back (the graphics chip lost while the phone slept, say) would hold
        // up every line after it. Start over with a fresh worker, unless a
        // download is running in this one.
        if ([...pending.values()].some((p) => p.download)) return;
        console.warn(`[TTS] ${why}; restarting the voice worker`);
        restartWorker(why);
      }, opts.timeoutMs);
    }
    pending.set(id, entry);
    getWorker().postMessage({ id, action, payload }, opts?.transfer ?? []);
  });
}

// ─── public API ─────────────────────────────────────────────────────────────

export function storedVoices(): Promise<string[]> {
  return call<string[]>('stored');
}

/**
 * Which engine owns a voice. The worker cannot work this out itself for custom
 * voices, which live in localStorage on this side, so it travels with every
 * request that names a voice.
 */
function engineOf(voiceId: string): TtsEngine {
  const info = getVoiceInfo(voiceId);
  return info ? voiceEngine(info) : 'piper';
}

export function isVoiceInstalled(voiceId: string): Promise<boolean> {
  return call<boolean>('installed', { voiceId, engine: engineOf(voiceId) });
}

/**
 * Downloads under way, by voice. Asking for a voice that is already coming in
 * joins that download instead of starting a second one — the first-launch
 * Heart download, the talking head, Settings and Install everything can all
 * ask for the same voice at once, and two writers to one 310 MB file would
 * each leave the other's work half-done.
 */
const downloading = new Map<
  string,
  { promise: Promise<void>; listeners: Set<(p: TtsProgress) => void> }
>();

export function downloadVoice(
  voiceId: string,
  onProgress?: (p: TtsProgress) => void
): Promise<void> {
  let entry = downloading.get(voiceId);
  if (!entry) {
    const listeners = new Set<(p: TtsProgress) => void>();
    const info = getVoiceInfo(voiceId);
    const source: TtsSource | undefined = info ? resolveVoiceSource(info) ?? undefined : undefined;
    const promise = call<void>(
      'download',
      { voiceId, source, engine: engineOf(voiceId) },
      { onProgress: (p) => listeners.forEach((l) => l(p)) }
    ).finally(() => {
      downloading.delete(voiceId);
      // The packs check-up counts voices; this tells it to count again.
      window.dispatchEvent(new CustomEvent('voicesUpdated'));
    });
    entry = { promise, listeners };
    downloading.set(voiceId, entry);
  }
  if (onProgress) entry.listeners.add(onProgress);
  return entry.promise;
}

/** True while this voice is downloading, whoever asked for it. */
export function isVoiceDownloading(voiceId: string): boolean {
  return downloading.has(voiceId);
}

// ─── the first voice ────────────────────────────────────────────────────────
// A new user gets Heart without asking: it starts downloading behind the app on
// first launch. A device that cannot run the natural voices gets Standard. The
// rest wait for the button in Settings → Read Aloud.

/** Heart where the natural voices are offered, Standard where they aren't. */
export async function firstVoiceId(): Promise<string> {
  return (await canUseGraphicsChip()) ? 'af_heart' : DEFAULT_TTS_VOICE;
}

/** The first-launch download while it runs, with how far along it is. Null otherwise. */
export const firstVoiceDownload = writable<{ voiceId: string; label: string; pct: number } | null>(
  null
);

/** Make a voice the one Read Aloud uses, and tell everything showing it. */
export function adoptVoice(voiceId: string): void {
  if (getTtsSettings().voiceId === voiceId) return;
  updateTtsSettings({ voiceId });
  window.dispatchEvent(new CustomEvent('settingsUpdated'));
}

/**
 * Fetch the first voice in the background. Does nothing on a device that
 * already has a voice. Never throws: if it fails, the talking head offers the
 * same voice when it is tapped.
 */
export async function getFirstVoice(): Promise<void> {
  if (!isTtsSupported()) return;
  try {
    const stored = await storedVoices();
    // The Android app comes with every voice, so there is nothing to fetch,
    // only the first voice to choose.
    if (IS_ANDROID_APP) {
      const voiceId = await firstVoiceId();
      if (stored.includes(voiceId)) adoptVoice(voiceId);
      return;
    }
    if (stored.length > 0) return;
    const voiceId = await firstVoiceId();
    const label = getVoiceInfo(voiceId)?.label ?? voiceId;
    firstVoiceDownload.set({ voiceId, label, pct: 0 });
    await downloadVoice(voiceId, ({ loaded, total }) => {
      firstVoiceDownload.set({
        voiceId,
        label,
        pct: total > 0 ? Math.round((100 * loaded) / total) : 0,
      });
    });
    adoptVoice(voiceId);
    console.log(`[TTS] First voice ready: ${label}`);
  } catch (err) {
    console.warn('[TTS] First voice download failed; the talking head will offer it:', err);
  } finally {
    firstVoiceDownload.set(null);
  }
}

/**
 * Which voice a Read Aloud button should use or offer. The saved voice when it
 * is on the device. Otherwise the first-launch voice if it is still coming in,
 * or the first voice when the device has none at all, so a new user is never
 * offered Standard where Heart would run. Failing all that, the saved voice.
 */
export async function voiceToOffer(savedId: string): Promise<string> {
  if (await isVoiceInstalled(savedId)) return savedId;
  const pending = get(firstVoiceDownload);
  if (pending) return pending.voiceId;
  if ((await storedVoices()).length === 0) return firstVoiceId();
  return savedId;
}

export async function removeVoice(voiceId: string): Promise<void> {
  await call<void>('remove', { voiceId, engine: engineOf(voiceId) });
  unregisterCustomVoice(voiceId);
  window.dispatchEvent(new CustomEvent('voicesUpdated'));
}

// ─── the shared Kokoro model ────────────────────────────────────────────────
// Every Kokoro voice runs on one 310 MB model. It is downloaded with the first
// voice and outlives the rest, so its presence has to be visible separately —
// the second voice costs half a megabyte, and the UI should say so.

/** True once the shared model is on disk, so further Kokoro voices are cheap. */
export function hasKokoroModel(): Promise<boolean> {
  return call<boolean>('hasKokoroModel');
}

/** Free the shared 310 MB. Every Kokoro voice stops working until re-downloaded. */
export function removeKokoroModel(): Promise<void> {
  return call<void>('removeKokoroModel');
}

/**
 * What installing this voice will actually cost right now.
 *
 * A Piper voice is always its own size. A Kokoro voice is 310 MB the first time
 * and about half a megabyte after that, so a fixed figure would be wrong in one
 * direction or the other every time.
 */
export async function voiceDownloadSizeMB(info: TtsVoiceInfo): Promise<number> {
  if (voiceEngine(info) !== 'kokoro') return info.approxSizeMB;
  return (await hasKokoroModel()) ? 1 : info.approxSizeMB;
}

/**
 * Install a cloned/custom voice from a picked .onnx model + .json config.
 * Registers it so it shows up alongside the built-in voices. Returns the id.
 */
export async function installVoiceFromFiles(
  modelFile: File,
  configFile: File,
  meta?: { label?: string }
): Promise<string> {
  const id = voiceIdFromFilename(modelFile.name);
  const configText = await configFile.text();
  // Read the rate before the buffer is transferred away — the reading engine
  // needs it to know whether this voice can share a segment with another.
  let sampleRate = 22050;
  try {
    sampleRate = JSON.parse(configText)?.audio?.sample_rate || 22050;
  } catch {
    // installData validates the config properly and will reject it.
  }
  const [model, config] = await Promise.all([modelFile.arrayBuffer(), configFile.arrayBuffer()]);
  await call<void>('installData', { voiceId: id, model, config }, { transfer: [model, config] });
  registerCustomVoice({
    id,
    label: meta?.label?.trim() || modelFile.name.replace(/\.onnx$/i, ''),
    quality: 'custom',
    approxSizeMB: Math.max(1, Math.round(modelFile.size / 1024 / 1024)),
    lang: 'en',
    sampleRate,
    custom: true,
  });
  return id;
}

/**
 * Synthesize one piece of text; resolves to a playable WAV blob.
 *
 * `speech` overrides the pronunciation the voice would use on its own — that is
 * how one Greek download serves both Modern and reconstructed Koine without
 * being reinstalled. Omit it for ordinary English reading.
 */
export async function synthesizeSpeech(
  text: string,
  voiceId: string,
  speech?: { espeakVoice?: string; substitutions?: Record<string, string> }
): Promise<Blob> {
  const info = getVoiceInfo(voiceId);
  const engine = info ? voiceEngine(info) : 'piper';
  // Names are fixed on the way to English voices only, so a Greek reading is untouched.
  const said = info?.lang === 'en' && !speech?.espeakVoice ? respellNames(text) : text;

  // The two engines are told about pronunciation in different ways. Kokoro has
  // no config file of its own, so its espeak language comes from the catalog;
  // `speech` is the Greek override and is Piper's alone — passing it to Kokoro
  // would ask an English voice to read with Greek rules.
  const payload =
    engine === 'kokoro'
      ? { text: said, voiceId, engine, phonemeVoice: info?.phonemeVoice ?? 'en-us' }
      : {
          text: said,
          voiceId,
          engine,
          espeakVoice: speech?.espeakVoice,
          substitutions: speech?.substitutions,
        };

  const wav = await call<ArrayBuffer>('synthesize', payload, { timeoutMs: SYNTH_TIMEOUT_MS });
  return new Blob([wav], { type: 'audio/wav' });
}

/**
 * Speak one Greek word on its own.
 *
 * The voice cannot render a two- or three-sound utterance, so the word is
 * synthesized inside a carrier and cut back out in the worker. Rejects rather
 * than returning audio it could not verify.
 */
export async function synthesizeWordSpeech(
  word: string,
  voiceId: string,
  speech?: { espeakVoice?: string; substitutions?: Record<string, string> }
): Promise<Blob> {
  const wav = await call<ArrayBuffer>(
    'synthesizeWord',
    { text: word, voiceId, espeakVoice: speech?.espeakVoice, substitutions: speech?.substitutions },
    { timeoutMs: SYNTH_TIMEOUT_MS }
  );
  return new Blob([wav], { type: 'audio/wav' });
}

/**
 * Say one Hebrew word, already turned into sounds by hebrewWordSounds. Same
 * carrier and cut as synthesizeWordSpeech, on the Hebrew voice.
 */
export async function synthesizeHebrewWordSpeech(sounds: string[]): Promise<Blob> {
  const wav = await call<ArrayBuffer>(
    'synthesizeSounds',
    { sounds, voiceId: HEBREW_VOICE_ID, pace: HEBREW_WORD_PACE },
    { timeoutMs: SYNTH_TIMEOUT_MS }
  );
  return new Blob([wav], { type: 'audio/wav' });
}

// ─── shared audio element (iOS autoplay workaround) ─────────────────────────

let sharedAudio: HTMLAudioElement | null = null;

export function getSharedTtsAudio(): HTMLAudioElement {
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
    // Attached to the page rather than left floating. Some phones only surface
    // lock-screen controls for an element that is actually in the document, and
    // a detached element is easier for the browser to treat as disposable.
    // Hidden, not display:none — a hidden element may be skipped entirely.
    sharedAudio.setAttribute('aria-hidden', 'true');
    sharedAudio.style.cssText = 'position:absolute;width:0;height:0;opacity:0;pointer-events:none;';
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(sharedAudio);
    }
  }
  return sharedAudio;
}

/**
 * Call from inside a user tap before any async work. Playing a tiny silent
 * clip "unlocks" the shared element so later programmatic .play() calls
 * (next verse, next chapter) are allowed on iOS.
 */
export function unlockTtsAudio(): void {
  const audio = getSharedTtsAudio();
  if (audio.dataset.unlocked === 'true') return;
  audio.src = makeSilentWavUrl();
  audio.play().then(
    () => {
      audio.dataset.unlocked = 'true';
    },
    () => {
      // A later real play from a tap will unlock it instead.
    }
  );
}

let silentWavUrl: string | null = null;

function makeSilentWavUrl(): string {
  if (silentWavUrl) return silentWavUrl;
  const sampleRate = 22050;
  const samples = 220; // ~10ms of silence
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  view.setUint32(0, 0x46464952, true);
  view.setUint32(4, view.buffer.byteLength - 8, true);
  view.setUint32(8, 0x45564157, true);
  view.setUint32(12, 0x20746d66, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x61746164, true);
  view.setUint32(40, samples * 2, true);
  silentWavUrl = URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }));
  return silentWavUrl;
}

// ─── dev console hook ───────────────────────────────────────────────────────

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as any).__tts = {
    voices: TTS_VOICES,
    extractSpeechText: (text: string) =>
      import('../lib/verseRendering.js').then((m) => m.extractSpeechText(text)),
    stored: storedVoices,
    download: (id: string = DEFAULT_TTS_VOICE) =>
      downloadVoice(id, (p) =>
        console.log(`[TTS] download ${((100 * p.loaded) / (p.total || 1)).toFixed(0)}%`)
      ),
    remove: removeVoice,
    synthesize: synthesizeSpeech,
    speak: async (text: string, id: string = DEFAULT_TTS_VOICE) => {
      const t0 = performance.now();
      const blob = await synthesizeSpeech(text, id);
      console.log(`[TTS] synthesized in ${(performance.now() - t0).toFixed(0)}ms`);
      const audio = getSharedTtsAudio();
      audio.src = URL.createObjectURL(blob);
      await audio.play();
    },
  };
}

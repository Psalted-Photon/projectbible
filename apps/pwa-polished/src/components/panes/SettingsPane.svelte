<script lang="ts">
  import { reloadApp } from '../../lib/back/webHistory';
  import { ArrowRight, X } from "phosphor-svelte";
  import { onMount, onDestroy, tick } from "svelte";
  import {
    applyTheme, getSettings, updateSettings, getTtsSettings, getWakeAlarmSettings,
    getCustomThemeSettings, applyCustomThemeVars, MAX_COLOR_PRESETS,
  } from "../../adapters/settings";
  import { formatDays, formatTime12h } from "../../lib/alarm/alarmSchedule";
  import {
    getAllVoices,
    getSelectableVoices,
    storedVoices,
    isTtsSupported,
    DEFAULT_TTS_VOICE,
    firstVoiceDownload,
    installVoiceFromFiles,
    type TtsVoiceInfo,
  } from "../../adapters/tts";
  import {
    installAllVoices,
    voicesStillToInstall,
    estimateVoicesMB,
    installBusy,
    installMessage,
    installStatus,
  } from "../../lib/packInstaller";
  import { paneStore, settingsSpot } from "../../stores/paneStore";
  import {
    Gear,
    Palette,
    BookOpenText,
    SpeakerHigh,
    Globe,
    Package,
    LockSimple,
    Wrench,
    DownloadSimple,
    Alarm,
    CheckCircle,
    CloudArrowDown,
    Trash,
    Microphone,
  } from 'phosphor-svelte';
  import InterlinearControls from "../InterlinearControls.svelte";
  import SettingsSection from "../SettingsSection.svelte";
  import PacksCheckup from "../PacksCheckup.svelte";
  import VoiceControlDownloads from "../VoiceControlDownloads.svelte";
  import VoiceCommandTry from "../VoiceCommandTry.svelte";
  import {
    micButtonOn,
    setMicButtonOn,
    micButtonSize,
    setMicButtonSize,
    micButtonGrip,
    setMicButtonGrip,
    MIC_BUTTON_SIZES,
    MIC_BUTTON_GRIPS,
    type MicButtonSize,
    type MicButtonGrip,
  } from "../../lib/voice/holdToTalk";
  import InstallBar from "../InstallBar.svelte";
  import { checkupDot } from "../../lib/packCheckup";
  import { DOT_SIZES, DOT_COLORS, applyNotifyDot, type DotSize, type DotColor } from "../../lib/notifyDot";
  import NotifyDot from "../NotifyDot.svelte";
  import { getInterlinearSettings } from "../../adapters/settings";
  import { closeDB } from "../../adapters/db";
  import { getReaderFont } from "../../lib/readerFonts";
  import ColorField from "../ColorField.svelte";
  import FontField from "../FontField.svelte";
  import SectionTabs from "../SectionTabs.svelte";
  import { contrastRatio, isLowContrast, isValidHex, redLetterFor } from "../../lib/themeColors";
  import { tutorial } from "../../tutorial/state";
  import { isInstalledApp, isIOS, isPhoneOrTablet } from "../../lib/device";
  import { canInstall, promptInstall } from "../../lib/installPrompt";
  import { IS_ANDROID_APP } from "../../lib/platform";
  import { frontScreenJumpOn, phoneFolds, setFrontScreenJump } from "../../lib/frontScreen";
  import { appInfo, checkForAppUpdate } from "../../lib/android/appUpdate";
  import { journalLock, getRelockAfterMs, setRelockAfterMs, RELOCK_OPTIONS } from "../../lib/journalLock/lockState";
  import { userProfileStore } from "../../stores/userProfileStore";
  import JournalLockManage from "../JournalLockManage.svelte";
  import JournalLockDialog from "../JournalLockDialog.svelte";
  import { showNotice } from "../../stores/noticeStore";
  import { BAR_SIZES, applyBarSize, type BarSize } from "../../lib/barSize";
  import { MOTION_SETTINGS, applyMotion, type MotionSetting } from "../../lib/motion";
  import { askConfirm } from "../../stores/confirmStore";
  import { availableTranslations } from "../../stores/navigationStore";
  import { translationLabel } from "../../lib/bibleData";
  import { syncService } from "../../lib/sync";
  import { pendingWork, describePending } from "../../lib/sync/clearPersonalData";
  import {
    devOptionsUnlocked, showEruda, hideDevOptions, UNLOCK_TAPS, UNLOCK_WINDOW_MS,
  } from "../../lib/devOptions";

  /**
   * Appearance changes land on the reader live, so the pane asks its shell to
   * drop the dim + blur while that section is open — you can't judge a color
   * you can't see. Bound by Pane.svelte; every other section keeps the blur.
   */
  export let clearBackdrop = false;

  let theme: "light" | "dark" | "auto" | "sepia" | "custom" = "dark";

  // ── Custom theme ────────────────────────────────────────────────────────
  let customFontId = "";
  let customTextColor = "#e0e0e0";
  let customBgColor = "#1a1a1a";
  let customTextPresets: string[] = [];
  let customBgPresets: string[] = [];
  /** Edit mode turns each swatch into a delete button. */
  let editingTextPresets = false;
  let editingBgPresets = false;

  /** One section of the Custom panel shows at a time, like the share card's. */
  const THEME_TABS = [
    { id: "font", label: "Font" },
    { id: "text", label: "Text color" },
    { id: "bg", label: "Background" },
  ];
  let customTab = "font";

  $: activeFont = getReaderFont(customFontId);
  $: customContrast = contrastRatio(customTextColor, customBgColor);
  $: customLowContrast = isLowContrast(customTextColor, customBgColor);
  // Placeholder swatches for the unfilled slots. Clamped at zero because a
  // list synced from another device could in principle arrive over-length,
  // and Array(-1) throws.
  $: textSlotsFree = Array(Math.max(0, MAX_COLOR_PRESETS - customTextPresets.length)).fill(0);
  $: bgSlotsFree = Array(Math.max(0, MAX_COLOR_PRESETS - customBgPresets.length)).fill(0);

  function currentCustom() {
    return {
      fontId: customFontId,
      textColor: customTextColor,
      bgColor: customBgColor,
      textPresets: customTextPresets,
      bgPresets: customBgPresets,
    };
  }

  /** Store the current color in the next free slot. Duplicates are a no-op. */
  function savePreset(kind: "text" | "bg") {
    const color = kind === "text" ? customTextColor : customBgColor;
    if (!isValidHex(color)) return;
    const list = kind === "text" ? customTextPresets : customBgPresets;
    if (list.includes(color) || list.length >= MAX_COLOR_PRESETS) return;
    if (kind === "text") customTextPresets = [...list, color];
    else customBgPresets = [...list, color];
  }

  function removePreset(kind: "text" | "bg", index: number) {
    if (kind === "text") customTextPresets = customTextPresets.filter((_, i) => i !== index);
    else customBgPresets = customBgPresets.filter((_, i) => i !== index);
  }

  function usePreset(kind: "text" | "bg", color: string) {
    if (kind === "text") customTextColor = color;
    else customBgColor = color;
  }
  let fontSize = 18;
  let lineSpacing = 1.8;
  let verseLayout: "one-per-line" | "paragraph" | "paragraph-no-verse-numbers" = "one-per-line";
  let wordWrap: boolean = true;
  let allowRotation: boolean = false;
  let navBarPinned: boolean = false;
  let navBarClock: boolean = true;
  let navBarSize: BarSize = "normal";
  let notifyDotSize: DotSize = "normal";
  let notifyDotColor: DotColor = "accent";
  let motionSetting: MotionSetting = "system";
  let showRedLetter: boolean = true;
  let themedTitles: boolean = true;
  let connectionsStrip: boolean = true;
  let showArt: boolean = true;
  let showPlaceMarkers: boolean = false;
  let showSoloMarking: boolean = true;
  let showOtQuotes: boolean = true;
  let selectionMenu: 'classic' | 'radial' = 'radial';
  let crumbTap: 'auto' | 'manual' = 'auto';
  let bookListOneColumn: boolean = false;
  let measureUnits: 'us' | 'metric' = 'us';
  // Moved here from Profile → Settings. Empty means not set.
  let defaultOT = "";
  let defaultNT = "";
  let timezone: string = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const TIMEZONE_OPTIONS: { label: string; value: string }[] = [
    { label: 'Auto-detect (browser)', value: '' },
    { label: 'UTC',                        value: 'UTC' },
    { label: 'Atlantic (Halifax)',          value: 'America/Halifax' },
    { label: 'Eastern (New York)',          value: 'America/New_York' },
    { label: 'Central (Chicago)',           value: 'America/Chicago' },
    { label: 'Mountain (Denver)',           value: 'America/Denver' },
    { label: 'Mountain no-DST (Phoenix)',   value: 'America/Phoenix' },
    { label: 'Pacific (Los Angeles)',       value: 'America/Los_Angeles' },
    { label: 'Alaska (Anchorage)',          value: 'America/Anchorage' },
    { label: 'Hawaii (Honolulu)',           value: 'Pacific/Honolulu' },
    { label: 'London (GMT/BST)',            value: 'Europe/London' },
    { label: 'Paris / Berlin (CET/CEST)',   value: 'Europe/Paris' },
    { label: 'Jerusalem',                   value: 'Asia/Jerusalem' },
    { label: 'Kolkata (IST)',               value: 'Asia/Kolkata' },
    { label: 'Tokyo (JST)',                 value: 'Asia/Tokyo' },
    { label: 'Sydney (AEST/AEDT)',          value: 'Australia/Sydney' },
  ];
  let clearing = false;
  /** Clear Cache is first counting unsent work, before it asks anything. */
  let checkingPending = false;
  let checkingUpdate = false;
  let autoCheckUpdates: boolean = true;
  let ttsVoice: string = 'en_US-lessac-medium';
  let ttsRate: number = 1.0;
  let ttsReadHeadings: boolean = false;
  let ttsHighlightVerse: boolean = true;
  let ttsGlowFollow: boolean = false;
  let ttsGreekPronunciation: 'modern' | 'reconstructed' = 'modern';
  let ttsBilingual: boolean = false;
  // Seeded synchronously so the dropdown is never empty on first paint, then
  // replaced once the graphics-chip check answers — that decides whether the
  // natural voices can be offered at all.
  let ttsVoices: TtsVoiceInfo[] = getAllVoices().filter((v) => v.engine !== "kokoro");
  // The dropdown only offers voices already on the device. Null until the
  // worker answers, so the no-voices card never flashes up on a device that
  // has them.
  let installedVoiceIds: string[] | null = null;
  $: shownVoices = installedVoiceIds
    ? ttsVoices.filter((v) => installedVoiceIds!.includes(v.id))
    : ttsVoices;
  $: naturalVoices = shownVoices.filter((v) => v.engine === "kokoro");
  $: standardVoices = shownVoices.filter((v) => v.engine !== "kokoro" && !v.custom);
  $: ownVoices = shownVoices.filter((v) => v.custom);
  $: noVoicesYet = installedVoiceIds !== null && shownVoices.length === 0;
  /** Voices one tap would still fetch, and roughly how big that is. */
  let missingVoiceCount = 0;
  let missingVoiceMB = 0;
  /** This pane started the voice download (installBusy alone may be a pack). */
  let gettingVoices = false;
  // The first-launch voice landing while this pane is open: list it and show
  // it as the voice, or the next save here would put the old voice back.
  let firstVoiceWasDownloading = false;
  $: if ($firstVoiceDownload) {
    firstVoiceWasDownloading = true;
  } else if (firstVoiceWasDownloading) {
    firstVoiceWasDownloading = false;
    ttsVoice = getTtsSettings().voiceId;
    void refreshVoiceInventory();
  }
  let alarmSummary = "";

  // ── Instant save ────────────────────────────────────────────────────────
  // There is no Save button: every control commits the moment you touch it,
  // driven by the reactive block at the bottom of this script. The debounce
  // keeps a slider drag from writing localStorage and re-rendering the reader
  // on every tick; the Supabase push rides on its own 2s debounce inside
  // updateSettings, so it needs nothing from us.
  const PERSIST_DEBOUNCE_MS = 200;
  /**
   * Reactive blocks run once at init with the declared defaults, before
   * onMount has loaded the real settings — persisting then would clobber
   * them with a fresh-install blob.
   */
  let hydrated = false;
  /** Last payload written, so a re-run with unchanged values stays a no-op. */
  let lastPersisted = "";
  /** The same, as values, so only what changed since goes out. */
  let lastPayload: ReturnType<typeof settingsPayload> | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set while this pane announces its own write, so it doesn't re-read it. */
  let announcing = false;

  function settingsPayload() {
    return {
      theme,
      fontSize,
      lineSpacing,
      verseLayout,
      wordWrap,
      allowRotation,
      navBarPinned,
      navBarClock,
      navBarSize,
      notifyDotSize,
      notifyDotColor,
      motion: motionSetting,
      showRedLetter,
      themedTitles,
      connectionsStrip,
      showArt,
      showPlaceMarkers,
      showSoloMarking,
      showOtQuotes,
      selectionMenu,
      crumbTap,
      bookListOneColumn,
      measureUnits,
      // "" rather than left out, so Not set reaches the account's other
      // devices too. The old single setting goes now that the pair is set.
      dailyDriverEnglishOT: defaultOT,
      dailyDriverEnglishNT: defaultNT,
      dailyDriverEnglish: undefined,
      timezone: timezone || undefined,
      autoCheckUpdates,
      customTheme: currentCustom(),
      tts: {
        voiceId: ttsVoice,
        rate: ttsRate,
        readHeadings: ttsReadHeadings,
        highlightVerse: ttsHighlightVerse,
        glowFollow: ttsGlowFollow,
        greekPronunciation: ttsGreekPronunciation,
        bilingualReading: ttsBilingual,
      },
    };
  }

  function persistNow() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    const payload = settingsPayload();
    const snapshot = JSON.stringify(payload);
    if (snapshot === lastPersisted) return;
    const before = lastPayload;
    lastPersisted = snapshot;
    lastPayload = payload;

    // Only what was changed here goes out. The nav bar pin, the Read Aloud
    // controls and a sync from another device all write settings while this
    // pane is open, and writing the whole pane back put their old values over
    // them on the next touch.
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const updates: Record<string, unknown> = {};
    for (const key of Object.keys(payload) as (keyof typeof payload)[]) {
      if (key === "tts" || key === "dailyDriverEnglish") continue;
      if (!before || !same(payload[key], before[key])) updates[key] = payload[key];
    }
    // The old single default goes once the pair is set.
    if ("dailyDriverEnglishOT" in updates || "dailyDriverEnglishNT" in updates) {
      updates.dailyDriverEnglish = undefined;
    }
    const ttsChanges: Record<string, unknown> = {};
    for (const key of Object.keys(payload.tts) as (keyof typeof payload.tts)[]) {
      if (!before || !same(payload.tts[key], before.tts[key])) ttsChanges[key] = payload.tts[key];
    }
    if (Object.keys(ttsChanges).length > 0) updates.tts = { ...getTtsSettings(), ...ttsChanges };
    if (Object.keys(updates).length === 0) return;

    updateSettings(updates as Parameters<typeof updateSettings>[0]);
    // Tell BibleReader, the navbar and the reading engine to re-read.
    announcing = true;
    try {
      window.dispatchEvent(new CustomEvent("settingsUpdated"));
    } finally {
      announcing = false;
    }
  }

  /**
   * Settings changed somewhere else while the pane is open: show them. Left
   * alone while a change made here is still waiting to be written.
   */
  function settingsChangedElsewhere() {
    if (announcing || persistTimer || !hydrated) return;
    loadFromStore();
  }

  function schedulePersist() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(persistNow, PERSIST_DEBOUNCE_MS);
  }

  /** A change made a moment before the app is backgrounded still lands. */
  function flushOnHide() {
    if (document.hidden && persistTimer) persistNow();
  }

  // ── Section collapse ────────────────────────────────────────────────────
  // Everything starts closed, so the pane opens as a short contents page.
  // Sections are independent — opening one never closes another.
  let openSections = {
    appearance: false,
    reader: false,
    interlinear: false,
    readAloud: false,
    voiceControl: false,
    general: false,
    privacy: false,
    storage: false,
    devOptions: false,
  };

  // ── Journal lock ────────────────────────────────────────────────────────
  // Lives in lib/journalLock, outside the settings payload: the lock itself
  // syncs with the account, and the relock time stays with each device.
  let relockMs = getRelockAfterMs();
  let lockDialog: 'turn-on' | 'turn-off' | 'new-code' | null = null;

  $: journalLockOn = $journalLock.mode !== 'off';

  function toggleJournalLock() {
    if (!journalLockOn) {
      if ($userProfileStore.isSignedIn) lockDialog = 'turn-on';
    } else if ($journalLock.unlocked) {
      lockDialog = 'turn-off';
    }
  }

  // ── Opened at a spot ────────────────────────────────────────────────────
  // The Read Aloud loading card opens Settings at the voice. The list of
  // voices shows once the worker has answered, so it waits for that.
  let voiceLabelEl: HTMLElement | null = null;
  let voiceSpotlit = false;
  $: if ($settingsSpot === "voice") openSections.readAloud = true;
  $: if ($settingsSpot === "voice" && voiceLabelEl && installedVoiceIds) void showVoice(voiceLabelEl);

  async function showVoice(target: HTMLElement): Promise<void> {
    settingsSpot.set(null);
    await tick();
    target.scrollIntoView({ block: "center" });
    voiceSpotlit = true;
    setTimeout(() => (voiceSpotlit = false), 2500);
  }

  $: clearBackdrop = openSections.appearance;

  // Closed headers carry a summary of what is set inside, so the common
  // question ("what's my font size again?") is answered without a tap.
  const THEME_LABELS: Record<string, string> = {
    auto: "Auto", sepia: "Sepia", light: "Light", dark: "Dark", custom: "Custom",
  };
  const LAYOUT_LABELS: Record<string, string> = {
    "one-per-line": "Verse per line",
    paragraph: "Paragraph",
    "paragraph-no-verse-numbers": "Paragraph, no verse numbers",
  };

  $: appearanceSummary =
    `${THEME_LABELS[theme] ?? theme} · ${fontSize}px` +
    `${navBarSize === "normal" ? "" : ` · ${navBarSize === "small" ? "Small" : "Large"} bars`}` +
    `${motionSetting === "reduced" ? " · Reduced motion" : motionSetting === "off" ? " · Motion off" : ""}`;
  $: readerSummary =
    `${LAYOUT_LABELS[verseLayout] ?? verseLayout}${showRedLetter ? " · Red letters" : ""}` +
    `${navBarPinned ? " · Top bar pinned" : ""}`;
  $: readAloudSummary = noVoicesYet
    ? "No voices yet"
    : `${ttsVoices.find((v) => v.id === ttsVoice)?.label ?? ttsVoice} · ${ttsRate.toFixed(2)}×`;

  async function refreshVoiceInventory(): Promise<void> {
    if (!isTtsSupported()) return;
    try {
      const [selectable, stored, missing] = await Promise.all([
        getSelectableVoices(),
        storedVoices(),
        voicesStillToInstall(),
      ]);
      ttsVoices = selectable;
      installedVoiceIds = stored;
      missingVoiceCount = missing.length;
      missingVoiceMB = Math.round(await estimateVoicesMB(missing));
    } catch (err) {
      console.warn("[Settings] Could not list voices:", err);
    }
  }

  /**
   * The one button: every voice this device can run, natural ones first. If
   * the voice in use isn't on the device afterwards, Heart takes over -- or
   * Standard where the natural voices aren't offered.
   */
  async function getAllVoicesNow(): Promise<void> {
    if (gettingVoices || $installBusy) return;
    gettingVoices = true;
    try {
      const result = await installAllVoices();
      if (!result) {
        showNotice("Something else is downloading. Try again when it's done.", "error");
        return;
      }
      await refreshVoiceInventory();
      const have = installedVoiceIds ?? [];
      if (!have.includes(ttsVoice)) {
        ttsVoice = have.includes("af_heart")
          ? "af_heart"
          : have.includes(DEFAULT_TTS_VOICE)
            ? DEFAULT_TTS_VOICE
            : have[0] ?? ttsVoice;
      }
      if (result.outOfSpace) {
        showNotice("This device ran out of space before every voice finished.", "error");
      } else if (result.failed.length > 0) {
        showNotice(`Couldn't download: ${result.failed.join(", ")}. Tap the button to try again.`, "error");
      } else {
        showNotice("Voices downloaded. They work offline from now on.");
      }
    } finally {
      gettingVoices = false;
    }
  }
  $: generalSummary =
    `${TIMEZONE_OPTIONS.find((o) => o.value === timezone)?.label.replace(/ \(.*\)$/, "") ?? timezone}` +
    `${navBarClock ? "" : " · No clock"}` +
    ` · Rotation ${allowRotation ? "on" : "off"}`;
  $: voiceSummary = `Mic button ${$micButtonOn ? "on" : "off"}`;
  let recordQuality: "speech" | "music" = getSettings().recordQuality === "music" ? "music" : "speech";
  $: storageSummary = `Space · Updates${autoCheckUpdates || IS_ANDROID_APP ? "" : " (manual)"}`;
  $: devSummary = `Packs · Cache · eruda ${$showEruda ? "shown" : "hidden"}`;

  // ── Storage & Updates ───────────────────────────────────────────────────
  /** When the build this device is running was made. */
  const lastUpdated = new Date(__BUILD_TIME__).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  let voiceFileInput: HTMLInputElement;
  let addingVoice = false;

  /**
   * A Piper voice the reader brings themselves: its model (.onnx) and settings
   * (.onnx.json), picked together. Same install as Manage Packs; once it lands
   * it becomes the voice in use.
   */
  async function handleVoiceFiles(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = ""; // allow re-picking the same files
    if (files.length === 0) return;

    const model = files.find((f) => f.name.toLowerCase().endsWith(".onnx"));
    const config = files.find((f) => f.name.toLowerCase().endsWith(".json"));
    if (!model || !config) {
      showNotice("Pick both files for the voice: the model (.onnx) and its settings (.onnx.json).", "error");
      return;
    }

    addingVoice = true;
    try {
      const id = await installVoiceFromFiles(model, config);
      await refreshVoiceInventory();
      ttsVoice = id;
      showNotice("Voice added. It's now the voice in use.");
    } catch (err: any) {
      console.error("[Settings] Custom voice install failed:", err);
      showNotice(`Couldn't add the voice: ${err?.message ?? err}`, "error");
    } finally {
      addingVoice = false;
    }
  }

  /** Space this site takes on the device: packs, voices, maps, the app itself. */
  let storageUsed = "";

  function formatSize(bytes: number): string {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  async function measureStorage() {
    if (!navigator.storage?.estimate) {
      storageUsed = "Not reported by this browser";
      return;
    }
    try {
      const { usage = 0 } = await navigator.storage.estimate();
      storageUsed = formatSize(usage);
    } catch {
      storageUsed = "Not reported by this browser";
    }
  }

  // ── Dev Options unlock ──────────────────────────────────────────────────
  // Ten taps on the Storage & Updates header inside ten seconds. Every tap
  // counts, opening or closing, so it is ten quick taps whatever state the
  // section starts in.
  let devTaps: number[] = [];

  function storageHeaderTapped(e: CustomEvent<boolean>) {
    if (e.detail) void measureStorage();
    if ($devOptionsUnlocked) return;
    const now = Date.now();
    devTaps = [...devTaps.filter((t) => now - t < UNLOCK_WINDOW_MS), now];
    if (devTaps.length >= UNLOCK_TAPS) {
      devTaps = [];
      devOptionsUnlocked.set(true);
      showNotice("Dev Options unlocked. They're at the bottom of Settings.");
    }
  }

  function putDevOptionsAway() {
    hideDevOptions();
    openSections.devOptions = false;
    showNotice("Dev Options hidden");
  }
  $: privacySummary = journalLockOn
    ? `Journal lock on · ${relockMs === 0 ? "relocks immediately" : `relocks after ${RELOCK_OPTIONS.find((o) => o.ms === relockMs)?.label ?? ""}`}`
    : "Journal lock off";

  // Interlinear owns its own storage (InterlinearControls persists directly),
  // so its summary is read back rather than derived from a local variable.
  let interlinearSummary = "";

  // The alarm lives in its own pane, which can be open alongside this one —
  // refresh whenever settings change rather than only on mount. Interlinear
  // rides along for the same reason: the reader has its own quick toggle.
  function refreshExternalSummaries() {
    const alarm = getWakeAlarmSettings();
    alarmSummary = alarm.enabled
      ? `${formatTime12h(alarm.time)} · ${formatDays(alarm.days)}`
      : "off";

    const il = getInterlinearSettings();
    const preset = il.preset === "custom" ? "Custom" : il.preset.charAt(0).toUpperCase() + il.preset.slice(1);
    interlinearSummary = il.enabled ? `${preset} · on` : "off";
  }

  // Load settings on mount
  // "Jump to the front screen": its own write, outside the payload above,
  // because the phone has to hear of each change (lib/frontScreen.ts).
  let frontScreenJump = frontScreenJumpOn();
  let phoneFoldsHere = false;
  if (IS_ANDROID_APP) void phoneFolds().then((f) => (phoneFoldsHere = f));
  function frontScreenJumpChanged(e: Event) {
    frontScreenJump = (e.currentTarget as HTMLInputElement).checked;
    setFrontScreenJump(frontScreenJump);
  }

  onMount(() => {
    refreshExternalSummaries();
    window.addEventListener("settingsUpdated", refreshExternalSummaries);
    window.addEventListener("settingsUpdated", settingsChangedElsewhere);
    getSelectableVoices().then((v) => (ttsVoices = v));
    refreshVoiceInventory();
    loadFromStore();
    hydrated = true;
    document.addEventListener("visibilitychange", flushOnHide);
  });

  /** Every control from the stored settings. */
  function loadFromStore() {
    const settings = getSettings();
    theme = settings.theme || "dark";
    fontSize = settings.fontSize || 18;
    lineSpacing = settings.lineSpacing || 1.8;
    verseLayout = settings.verseLayout || "one-per-line";
    wordWrap = settings.wordWrap !== undefined ? settings.wordWrap : true;
    allowRotation = settings.allowRotation !== undefined ? settings.allowRotation : false;
    navBarPinned = settings.navBarPinned === true;
    navBarClock = settings.navBarClock !== false;
    navBarSize = settings.navBarSize ?? "normal";
    notifyDotSize = settings.notifyDotSize ?? "normal";
    notifyDotColor = settings.notifyDotColor ?? "accent";
    motionSetting = settings.motion ?? "system";
    showRedLetter = settings.showRedLetter !== false;
    themedTitles = settings.themedTitles !== false;
    connectionsStrip = settings.connectionsStrip !== false;
    showArt = settings.showArt !== false;
    showPlaceMarkers = settings.showPlaceMarkers === true;
    showSoloMarking = settings.showSoloMarking !== false;
    showOtQuotes = settings.showOtQuotes !== false;
    selectionMenu = settings.selectionMenu === 'classic' ? 'classic' : 'radial';
    crumbTap = settings.crumbTap === 'manual' ? 'manual' : 'auto';
    bookListOneColumn = settings.bookListOneColumn === true;
    measureUnits = settings.measureUnits === 'metric' ? 'metric' : 'us';
    defaultOT = settings.dailyDriverEnglishOT || "";
    defaultNT = settings.dailyDriverEnglishNT || "";
    timezone = settings.timezone || '';
    autoCheckUpdates = settings.autoCheckUpdates !== false; // default true
    const custom = getCustomThemeSettings();
    customFontId = custom.fontId;
    customTextColor = custom.textColor;
    customBgColor = custom.bgColor;
    customTextPresets = custom.textPresets;
    customBgPresets = custom.bgPresets;
    const tts = getTtsSettings();
    ttsVoice = tts.voiceId;
    ttsRate = tts.rate;
    ttsReadHeadings = tts.readHeadings;
    ttsHighlightVerse = tts.highlightVerse;
    ttsGlowFollow = tts.glowFollow;
    ttsGreekPronunciation = tts.greekPronunciation;
    ttsBilingual = tts.bilingualReading;

    // Everything above is now the stored state, so the next reactive pass
    // has nothing to write. Only real edits from here on.
    lastPayload = settingsPayload();
    lastPersisted = JSON.stringify(lastPayload);
  }

  onDestroy(() => {
    settingsSpot.set(null);
    window.removeEventListener("settingsUpdated", refreshExternalSummaries);
    window.removeEventListener("settingsUpdated", settingsChangedElsewhere);
    document.removeEventListener("visibilitychange", flushOnHide);
    // Closing the pane a split second after the last change must not lose it.
    if (persistTimer) persistNow();
  });

  /**
   * Delete one IndexedDB database. Resolves with null when it went, or with a
   * reason when it did not — a blocked delete used to resolve as though it had
   * succeeded, so the wipe could reload having removed nothing.
   */
  function deleteIndexedDbDatabase(name: string): Promise<string | null> {
    return new Promise((resolve) => {
      try {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => {
          console.log(`Deleted database: ${name}`);
          resolve(null);
        };
        request.onerror = () => {
          console.warn(`Failed to delete database: ${name}`, request.error);
          resolve(`${name} — ${request.error?.message ?? 'delete failed'}`);
        };
        request.onblocked = () => {
          console.warn(`Database deletion blocked: ${name}`);
          resolve(`${name} — still open in another tab`);
        };
      } catch (error) {
        console.warn(`Error deleting database: ${name}`, error);
        resolve(`${name} — ${error}`);
      }
    });
  }

  /** The app's version, shown under Check for updates. */
  let appVersionName = '';
  if (IS_ANDROID_APP) void appInfo().then((info) => (appVersionName = info?.versionName ?? ''));

  async function checkForUpdates() {
    // The web app updates through its service worker; the Android app updates
    // as a whole new app. The APK from irisbible.com looks there and offers
    // the new one in its own card (lib/android/appUpdate.ts); the Play Store
    // updates its build itself.
    if (IS_ANDROID_APP) {
      checkingUpdate = true;
      const result = await checkForAppUpdate(true);
      checkingUpdate = false;
      const version = appVersionName ? ` (version ${appVersionName})` : '';
      if (result === 'test') showNotice(`This is a test build from the PC${version}. It doesn't update itself.`, 'info');
      else if (result === 'play') showNotice('The Play Store keeps irisBible up to date.', 'info');
      else if (result === 'up-to-date') showNotice(`You're up to date${version}.`);
      else if (result === 'offline') showNotice("Couldn't reach irisbible.com. Check your connection and try again.", 'error');
      return;
    }
    if (!('serviceWorker' in navigator)) {
      showNotice("This browser can't check for app updates.", 'error');
      return;
    }
    checkingUpdate = true;
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        await registration.update();
      }
      // update() settles once the server has been asked. A new version shows
      // up as an installing (or waiting) worker; none means nothing changed.
      const incoming = registration?.installing ?? registration?.waiting;
      if (!incoming) {
        showNotice("You're up to date.");
        checkingUpdate = false;
        return;
      }
      // skipWaiting is on, so it takes over by itself; wait for that, then
      // reload so the new version is the one on screen.
      await new Promise<void>((resolve) => {
        const settle = () => {
          if (incoming.state === 'activated' || incoming.state === 'redundant') resolve();
        };
        incoming.addEventListener('statechange', settle);
        settle();
        setTimeout(resolve, 15000);
      });
      sessionStorage.setItem('pb-updated', '1');
      reloadApp();
    } catch (err) {
      console.error('Update check failed:', err);
      showNotice("Couldn't check for updates. Try again later.", 'error');
      checkingUpdate = false;
    }
  }

  async function clearCacheAndReload() {
    // Unsent work lives in the databases this wipes. The same check signing
    // out makes: try to send it first, then put whatever is still waiting in
    // front of the user before anything else is asked.
    checkingPending = true;
    let pending;
    try {
      if (navigator.onLine && $userProfileStore.isSignedIn) {
        await syncService.forceSync().catch(() => {});
      }
      pending = await pendingWork();
    } catch (err) {
      // The button just went back to normal with nothing said. Nothing is
      // cleared without this answer: it is what keeps unsent work from loss.
      console.error('Clear cache: checking for unsent work failed', err);
      showNotice("Couldn't check for unsent changes, so nothing was cleared. Try again.", 'error');
      return;
    } finally {
      checkingPending = false;
    }
    if (pending.total > 0) {
      const one = pending.total === 1;
      const keepGoing = await askConfirm(
        `${describePending(pending)} ${one ? "has" : "have"} not reached the server yet.\n\n` +
          `Clearing the cache deletes ${one ? "it" : "them"} from this device, and ${one ? "it" : "they"} will be lost.`,
        { confirmLabel: "Clear anyway", cancelLabel: "Keep", danger: true },
      );
      if (!keepGoing) return;
    }

    if (!(await askConfirm(
      "This deletes everything cached on this device: downloaded packs, databases, the offline copy of the app and session data. " +
        "You'll need to download packs again afterwards.",
      { confirmLabel: "Continue", danger: true },
    ))) {
      return;
    }
    if (!(await askConfirm(
      "Are you sure? Packs and cached data can't be brought back. " +
        "If you're signed in, your synced settings and reading plans come back when you sign in again.",
      { confirmLabel: "Clear cache & reload", danger: true },
    ))) {
      return;
    }

    clearing = true;

    try {
      // 1. Clear all IndexedDB databases. Release our own connection first so
      // it cannot block its own wipe.
      if ('indexedDB' in window) {
        closeDB();
        // 'projectbible-packs' is where PackLoader keeps the downloaded files.
        // The name used to be spelled 'ProjectBible_Packs', which matches nothing,
        // so on browsers without indexedDB.databases() the payloads survived.
        const namesToDelete = new Set<string>(["projectbible", "projectbible-packs"]);
        if ('databases' in indexedDB) {
          try {
            const dbs = await indexedDB.databases();
            for (const db of dbs) {
              if (db.name) {
                namesToDelete.add(db.name);
              }
            }
          } catch (error) {
            console.warn('indexedDB.databases() not available:', error);
          }
        }
        const failures = (await Promise.all([...namesToDelete].map(deleteIndexedDbDatabase)))
          .filter((reason): reason is string => reason !== null);
        if (failures.length) {
          showNotice(
            "Couldn't clear everything:\n" +
            failures.join('\n') +
            '\nClose any other tabs running the app, then try again.',
            'error'
          );
          clearing = false;
          return;
        }
      }

      // 2. Clear all caches (Service Worker caches)
      if ('caches' in window) {
        const cacheNames = await caches.keys();
        await Promise.all(
          cacheNames.map(cacheName => {
            console.log(`Deleting cache: ${cacheName}`);
            return caches.delete(cacheName);
          })
        );
      }

      // 3. Unregister all service workers
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(
          registrations.map(registration => {
            console.log('Unregistering service worker');
            return registration.unregister();
          })
        );
      }

      // 4. Clear localStorage (except user settings if you want to preserve them)
      // Uncomment the next line if you want to clear everything including settings:
      // localStorage.clear();

      // 5. Clear sessionStorage
      sessionStorage.clear();

      // 6. Force reload from server (bypass cache)
      setTimeout(() => {
        reloadApp();
      }, 500);
    } catch (error) {
      console.error('Error clearing cache:', error);
      showNotice("Couldn't clear the cache. Try again, or restart the app first.", 'error');
      clearing = false;
    }
  }

  function applySettings() {
    // Apply theme
    applyTheme(theme);

    // applyTheme reads the custom theme back from storage, which is a step
    // behind while the user is still dragging a color picker — push the
    // in-progress values over the top so the preview is live.
    if (theme === "custom") applyCustomThemeVars(currentCustom());

    // Apply font size via CSS variable
    document.documentElement.style.setProperty(
      "--base-font-size",
      `${fontSize}px`,
    );

    // Apply line spacing via CSS variable
    document.documentElement.style.setProperty(
      "--line-spacing",
      lineSpacing.toString(),
    );

    applyBarSize(navBarSize);
    applyNotifyDot(notifyDotSize, notifyDotColor);
    applyMotion(motionSetting);

    // Apply word wrap
    if (wordWrap) {
      document.documentElement.style.setProperty("--word-wrap", "normal");
    } else {
      document.documentElement.style.setProperty("--word-wrap", "nowrap");
    }
  }

  function openPacksPane() {
    paneStore.openPane("packs", "right");
  }

  function openWakeAlarmPane() {
    paneStore.openPane("wakealarm", "right");
  }

  /**
   * "Install app". The tutorial offers this too, but the tour runs once and
   * someone who said no then has nowhere else to look, so the real home for it
   * is here.
   *
   * Three states. Installed already: grayed out, and it says so. Chrome has
   * handed us its install event: one tap. Anything else -- Safari always, since
   * iOS has no install API at all -- is instructions, because there is nothing
   * to call.
   */
  let installedApp = isInstalledApp();
  $: installReady = $canInstall && !installedApp;
  $: installHint = installedApp
    ? "irisBible is installed on this device."
    : installReady
      ? "Opens full screen, with no browser bar, and still works with no signal."
      : isIOS()
        ? "Tap the Share button at the bottom of Safari, then Add to Home Screen."
        : isPhoneOrTablet()
          ? "Open your browser’s menu, then tap Install app or Add to Home screen."
          : "Your browser has not offered to install irisBible. Look for an install icon in its address bar.";

  async function installApp() {
    if (!installReady) return;
    const outcome = await promptInstall();
    if (outcome === "accepted") {
      // The installed window is a separate launch; this tab stays a tab. Recheck
      // rather than assume, so the row tells the truth either way.
      installedApp = isInstalledApp();
      showNotice("irisBible is on your home screen.");
    }
  }

  // Every setting in the pane, listed so Svelte re-runs this on any change:
  // apply it to the page straight away, then write it in the background.
  $: {
    theme;
    fontSize;
    lineSpacing;
    verseLayout;
    wordWrap;
    allowRotation;
    navBarPinned;
    navBarClock;
    navBarSize;
    notifyDotSize;
    notifyDotColor;
    motionSetting;
    showRedLetter;
    themedTitles;
    connectionsStrip;
    showArt;
    showPlaceMarkers;
    showSoloMarking;
    showOtQuotes;
    selectionMenu;
    crumbTap;
    bookListOneColumn;
    measureUnits;
    defaultOT;
    defaultNT;
    timezone;
    autoCheckUpdates;
    customFontId;
    customTextColor;
    customBgColor;
    customTextPresets;
    customBgPresets;
    ttsVoice;
    ttsRate;
    ttsReadHeadings;
    ttsHighlightVerse;
    ttsGlowFollow;
    ttsGreekPronunciation;
    ttsBilingual;
    if (hydrated) {
      applySettings();
      schedulePersist();
    }
  }
</script>

<div class="settings-pane">
  <h2><span class="header-icon"><Gear size={20} weight="bold" /><span class="icon-overlay"><Gear size={20} weight="thin" /></span></span> Settings</h2>

  <SettingsSection title="Appearance" summary={appearanceSummary} bind:open={openSections.appearance}>
    <span slot="icon"><Palette size={16} weight="bold" /></span>

    <div class="setting-group">
      <label>
        <span class="label-text">Theme</span>
        <select bind:value={theme}>
          <option value="auto">Auto</option>
          <option value="sepia">Sepia</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="custom">Custom</option>
        </select>
      </label>
    </div>

    {#if theme === "custom"}
      <div class="custom-panel">
        <p class="cp-intro">
          Changes the Bible reader's typeface and colors only. Buttons, panels and
          book colors stay as they are.
        </p>

        <!-- Live preview, above the tabs so it stays in view whichever is open -->
        <div class="cp-field">
          <div
            class="cp-preview"
            style="background: {customBgColor};
                   color: {customTextColor};
                   font-family: {activeFont ? activeFont.stack : 'inherit'};
                   font-size: calc({fontSize}px * {activeFont ? activeFont.scale : 1});
                   line-height: calc({lineSpacing} * {activeFont ? activeFont.lead : 1})"
          >
            <span class="cp-vnum">16</span>For God so loved the world, that he gave his only
            begotten Son, <span style="color: {redLetterFor(customBgColor)}">that whosoever
            believeth in him should not perish, but have everlasting life.</span>
          </div>
          {#if customLowContrast}
            <p class="cp-warn">
              Low contrast ({customContrast.toFixed(1)}:1) — this may be hard to read.
              Saving anyway is fine.
            </p>
          {/if}
        </div>

        <div class="cp-tabbed">
          <SectionTabs tabs={THEME_TABS} bind:value={customTab} label="Custom theme" />

          {#if customTab === "font"}
            <div class="cp-field">
              <FontField bind:value={customFontId} />
              {#if activeFont?.note}
                <p class="cp-note">{activeFont.note}</p>
              {/if}
            </div>

          {:else if customTab === "text"}
            <div class="cp-field">
              <ColorField bind:value={customTextColor} label="Reader text">
                <button
                  class="cp-save"
                  disabled={customTextPresets.includes(customTextColor) || customTextPresets.length >= MAX_COLOR_PRESETS}
                  on:click={() => savePreset("text")}
                >Add</button>
              </ColorField>
              <div class="cp-head">
                <span class="cp-sub">Saved colors</span>
                <button
                  class="cp-edit"
                  class:on={editingTextPresets}
                  disabled={customTextPresets.length === 0}
                  on:click={() => (editingTextPresets = !editingTextPresets)}
                >{editingTextPresets ? "Done" : "Edit"}</button>
              </div>
              <div class="cp-presets">
                {#each customTextPresets as color, i}
                  <button
                    class="cp-swatch"
                    class:removing={editingTextPresets}
                    style="background: {color}"
                    title={color}
                    on:click={() => (editingTextPresets ? removePreset("text", i) : usePreset("text", color))}
                  >{#if editingTextPresets}<span class="cp-x"><X size="1em" weight="bold" /></span>{/if}</button>
                {/each}
                {#each textSlotsFree as _}
                  <span class="cp-swatch empty"></span>
                {/each}
              </div>
            </div>

          {:else}
            <div class="cp-field">
              <ColorField bind:value={customBgColor} label="Reader background">
                <button
                  class="cp-save"
                  disabled={customBgPresets.includes(customBgColor) || customBgPresets.length >= MAX_COLOR_PRESETS}
                  on:click={() => savePreset("bg")}
                >Add</button>
              </ColorField>
              <div class="cp-head">
                <span class="cp-sub">Saved colors</span>
                <button
                  class="cp-edit"
                  class:on={editingBgPresets}
                  disabled={customBgPresets.length === 0}
                  on:click={() => (editingBgPresets = !editingBgPresets)}
                >{editingBgPresets ? "Done" : "Edit"}</button>
              </div>
              <div class="cp-presets">
                {#each customBgPresets as color, i}
                  <button
                    class="cp-swatch"
                    class:removing={editingBgPresets}
                    style="background: {color}"
                    title={color}
                    on:click={() => (editingBgPresets ? removePreset("bg", i) : usePreset("bg", color))}
                  >{#if editingBgPresets}<span class="cp-x"><X size="1em" weight="bold" /></span>{/if}</button>
                {/each}
                {#each bgSlotsFree as _}
                  <span class="cp-swatch empty"></span>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    <div class="setting-group">
      <label>
        <span class="label-text">Font size: {fontSize}px</span>
        <input type="range" min="12" max="32" bind:value={fontSize} />
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Line spacing: {lineSpacing.toFixed(1)}</span>
        <input
          type="range"
          min="0.1"
          max="2.5"
          step="0.1"
          bind:value={lineSpacing}
        />
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Bar size</span>
        <select bind:value={navBarSize}>
          {#each BAR_SIZES as opt}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </label>
      <p class="section-description dev-note">
        The navigation bar, window headers and tabs. On this device only.
      </p>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Notification dot</span>
        <select bind:value={notifyDotSize}>
          {#each DOT_SIZES as opt}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </label>
      <div class="dot-colors" role="radiogroup" aria-label="Notification dot color">
        {#each DOT_COLORS as opt}
          <button
            type="button"
            class="dot-color"
            class:selected={notifyDotColor === opt.value}
            role="radio"
            aria-checked={notifyDotColor === opt.value}
            title={opt.label}
            style="--swatch: {opt.color}"
            on:click={() => (notifyDotColor = opt.value)}
          ><span class="dot-color-fill"></span></button>
        {/each}
        <span class="dot-preview" title="How it looks">
          <span class="dot-preview-gear"><NotifyDot show /></span>
        </span>
      </div>
      <p class="section-description dev-note">
        Shows on the gear when packs, updates or voices are waiting. On this device only.
      </p>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Motion</span>
        <select bind:value={motionSetting}>
          {#each MOTION_SETTINGS as opt}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </label>
      <p class="section-description dev-note">
        How much the app moves. Match my device follows your device's own reduce-motion switch;
        Reduced swaps movement for a quick fade; Off stops it all. On this device only.
      </p>
    </div>

  </SettingsSection>

  <SettingsSection title="Reader" summary={readerSummary} bind:open={openSections.reader}>
    <span slot="icon"><BookOpenText size={16} weight="bold" /></span>

    <div class="setting-group">
      <label>
        <span class="label-text">Default Old Testament translation</span>
        <select bind:value={defaultOT}>
          <option value="">Not set</option>
          {#each $availableTranslations as translation}
            <option value={translation}>{translationLabel(translation)}</option>
          {/each}
        </select>
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Default New Testament translation</span>
        <select bind:value={defaultNT}>
          <option value="">Not set</option>
          {#each $availableTranslations as translation}
            <option value={translation}>{translationLabel(translation)}</option>
          {/each}
        </select>
      </label>
      <p class="section-description dev-note">
        Going to a book in the other testament switches the reader to your
        default for it. A translation you pick yourself stays until then. New
        Bible windows open in your Old Testament default.
      </p>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Verse layout</span>
        <select bind:value={verseLayout}>
          <option value="one-per-line">Each verse on new line</option>
          <option value="paragraph">Paragraph (flow like book)</option>
          <option value="paragraph-no-verse-numbers">Paragraph, no verse numbers</option>
        </select>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={wordWrap} />
        <span class="label-text">Word wrap (wrap long lines)</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={navBarPinned} />
        <span class="label-text">Keep the top bar visible (never hide on scroll)</span>
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">When you tap a breadcrumb</span>
        <select bind:value={crumbTap}>
          <option value="auto">Go there and clear the ones after it (Auto)</option>
          <option value="manual">Go there and keep the ones after it, faded (Manual)</option>
        </select>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={bookListOneColumn} />
        <span class="label-text">Book list in one column on wide screens too</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={showRedLetter} />
        <span class="label-text">Words of Jesus in red letters</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={themedTitles} />
        <span class="label-text">Color chapter titles by book</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={connectionsStrip} />
        <span class="label-text">Connections strip under chapter titles (needs Connections pack)</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={showArt} />
        <span class="label-text">Show art icons on Bible scenes</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={showPlaceMarkers} />
        <span class="label-text">Underline multi-word place names (needs Encyclopedia pack)</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={showSoloMarking} />
        <span class="label-text">Mark passages only one Gospel tells</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={showOtQuotes} />
        <span class="label-text">Mark Old Testament Quotes and Echoes in the New Testament</span>
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Menu when you tap a word</span>
        <select bind:value={selectionMenu}>
          <option value="radial">Ring around the word</option>
          <option value="classic">Classic popup</option>
        </select>
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Measurements (tap a cubit, shekel or talent)</span>
        <select bind:value={measureUnits}>
          <option value="us">US (feet, pounds, gallons)</option>
          <option value="metric">Metric (meters, kilograms, liters)</option>
        </select>
      </label>
    </div>

    <SettingsSection
      title="Interlinear (Greek &amp; Hebrew)"
      summary={interlinearSummary}
      bind:open={openSections.interlinear}
      sub
    >
      <p class="section-description il-hint">
        Show the English equivalent stacked under each original-language word. A
        quick toggle also appears in the reader whenever a Greek or Hebrew
        translation is open.
      </p>
      <InterlinearControls />
    </SettingsSection>
  </SettingsSection>

  <SettingsSection title="Read Aloud (TTS Voice)" summary={readAloudSummary} bind:open={openSections.readAloud}>
    <span slot="icon"><SpeakerHigh size={16} weight="bold" /></span>

    <div class="setting-group">
      <p class="section-description il-hint">
        Reads any chapter out loud with an on-device AI voice. The voices download
        once and then work fully offline.
      </p>
      {#if $firstVoiceDownload}
        <p class="no-voices">
          Getting {$firstVoiceDownload.label}… {$firstVoiceDownload.pct}%
        </p>
      {:else if noVoicesYet}
        <p class="no-voices">You have no voices yet.</p>
        <button
          class="packs-button voices-button"
          on:click={getAllVoicesNow}
          disabled={gettingVoices || $installBusy}
        >
          <span class="icon"><DownloadSimple size={22} weight="bold" /></span>
          <span class="text">
            {gettingVoices && $installMessage
              ? $installStatus
              : `Get high-quality voices (~${missingVoiceMB} MB)`}
            {#if gettingVoices}<InstallBar />{/if}
          </span>
        </button>
      {:else}
      <label bind:this={voiceLabelEl} class="voice-label" class:spotlit={voiceSpotlit}>
        <span class="label-text">Voice</span>
        <select bind:value={ttsVoice}>
          {#if naturalVoices.length > 0}
            <optgroup label="Natural — closest to a real reader">
              {#each naturalVoices as v}
                <option value={v.id}>{v.label}</option>
              {/each}
            </optgroup>
            {#if standardVoices.length > 0}
              <optgroup label="Standard — lighter on the battery">
                {#each standardVoices as v}
                  <option value={v.id}>{v.label}</option>
                {/each}
              </optgroup>
            {/if}
          {:else}
            {#each standardVoices as v}
              <option value={v.id}>{v.label}</option>
            {/each}
          {/if}
          {#if ownVoices.length > 0}
            <optgroup label="Your voices">
              {#each ownVoices as v}
                <option value={v.id}>{v.label}</option>
              {/each}
            </optgroup>
          {/if}
        </select>
      </label>
      {#if installedVoiceIds && missingVoiceCount > 0}
        <button
          class="packs-button voices-button voices-button-small"
          on:click={getAllVoicesNow}
          disabled={gettingVoices || $installBusy}
        >
          <span class="icon"><DownloadSimple size={18} weight="bold" /></span>
          <span class="text">
            {gettingVoices && $installMessage
              ? $installStatus
              : `Get the rest of the voices (~${missingVoiceMB} MB)`}
            {#if gettingVoices}<InstallBar />{/if}
          </span>
        </button>
      {/if}
      {/if}
      <button
        class="packs-button voices-button voices-button-small add-voice-button"
        on:click={() => voiceFileInput?.click()}
        disabled={addingVoice || $installBusy}
      >
        <span class="icon"><Microphone size={18} weight="bold" /></span>
        <span class="text">{addingVoice ? "Adding voice…" : "Add custom voice"}</span>
      </button>
      <p class="install-hint add-voice-hint">
        Your own Piper voice, kept separate from ours. Pick its model (.onnx) and
        settings (.onnx.json) together.
      </p>
      <input
        type="file"
        accept=".onnx,.json,application/json"
        multiple
        hidden
        bind:this={voiceFileInput}
        on:change={handleVoiceFiles}
      />
      <label>
        <span class="label-text">Reading speed: {ttsRate.toFixed(2)}×</span>
        <input
          type="range"
          min="0.5"
          max="1.5"
          step="0.05"
          list="tts-rate-ticks"
          bind:value={ttsRate}
        />
        <!-- 1.0 sits exactly in the middle of 0.5–1.5, so the center tick is
             normal speed and the slider reads as a balance either side of it. -->
        <datalist id="tts-rate-ticks">
          <option value="0.5"></option>
          <option value="0.75"></option>
          <option value="1"></option>
          <option value="1.25"></option>
          <option value="1.5"></option>
        </datalist>
        <span class="speed-ticks" aria-hidden="true">
          <span>0.5×</span>
          <span class="speed-normal">Normal</span>
          <span>1.5×</span>
        </span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={ttsReadHeadings} />
        <span class="label-text">Read section headings aloud</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={ttsHighlightVerse} />
        <span class="label-text">Highlight the verse being read</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={ttsGlowFollow} />
        <span class="label-text">Soft glow drifts along the words</span>
      </label>
      <div class="greek-block">
        <p class="section-description il-hint">
          Greek and Hebrew texts read from the interlinear words, so the accents are
          right. Hebrew chapters have no voice yet, but Strong's Hebrew words are
          said in the Hebrew voice.
        </p>
        <label>
          <span class="label-text">Greek pronunciation</span>
          <select bind:value={ttsGreekPronunciation}>
            <option value="modern">Modern — as read in Greek churches</option>
            <option value="reconstructed">Reconstructed Koine — as taught in seminary</option>
          </select>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={ttsBilingual} />
          <span class="label-text">Read each verse in Greek, then in English</span>
        </label>
      </div>
      <button class="packs-button alarm-button" on:click={openWakeAlarmPane}>
        <span class="icon"><Alarm size={22} weight="bold" /></span>
        <span class="text">Auto-Read Alarm{alarmSummary ? ` — ${alarmSummary}` : ""}</span>
        <span class="arrow"><ArrowRight size="1em" weight="bold" /></span>
      </button>
    </div>

  </SettingsSection>

  <!-- The mic button's switch is kept per device by lib/voice/holdToTalk.ts,
       outside the settings payload. -->
  <SettingsSection title="Voice Control" summary={voiceSummary} bind:open={openSections.voiceControl}>
    <span slot="icon"><Microphone size={16} weight="bold" /></span>

    <div class="setting-group">
      <p class="section-description il-hint">
        Hold the mic button and say what you want: “go to Romans 6”, “open Matthew Henry”,
        “highlight verse 16 in yellow”. Let go and it happens. Notes can record too, and turn a
        recording into words on a page. It all runs on this device, offline.
      </p>
      <label class="checkbox-label">
        <input
          type="checkbox"
          checked={$micButtonOn}
          on:change={(e) => setMicButtonOn(e.currentTarget.checked)}
        />
        <span class="label-text">Show the mic button</span>
      </label>
      <!-- Only what's still to download: once both are in, nothing shows. -->
      <VoiceControlDownloads hideInstalled />
    </div>

    {#if $micButtonOn}
      <div class="setting-group">
        <label>
          <span class="label-text">Mic button size</span>
          <select
            value={$micButtonSize}
            on:change={(e) => setMicButtonSize(e.currentTarget.value as MicButtonSize)}
          >
            {#each MIC_BUTTON_SIZES as opt}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
        </label>
      </div>

      <div class="setting-group">
        <label>
          <span class="label-text">Drag dots</span>
          <select
            value={$micButtonGrip}
            on:change={(e) => setMicButtonGrip(e.currentTarget.value as MicButtonGrip)}
          >
            {#each MIC_BUTTON_GRIPS as opt}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
        </label>
        <p class="section-description dev-note">
          Which side of the mic button you drag it by. Hold the dots still for 2 seconds to hide
          the button. On this device only.
        </p>
      </div>
    {/if}

    <div class="setting-group">
      <span class="label-text">Try a command</span>
      <VoiceCommandTry />
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Recording quality</span>
        <select
          value={recordQuality}
          on:change={(e) => {
            recordQuality = e.currentTarget.value === 'music' ? 'music' : 'speech';
            updateSettings({ recordQuality });
          }}
        >
          <option value="speech">Speech (about 15 MB an hour)</option>
          <option value="music">Music (about 58 MB an hour)</option>
        </select>
      </label>
      <p class="section-description dev-note">
        For recordings in Notes. Speech is cleaned up for the words; Music keeps singing and
        instruments as they are. On this device only.
      </p>
    </div>
  </SettingsSection>

  <SettingsSection title="General" summary={generalSummary} bind:open={openSections.general}>
    <span slot="icon"><Globe size={16} weight="bold" /></span>

    <!-- On the home screen. Grayed out once it is installed, since there is
         nothing left to do, and the hint below says which state this is.
         Not in the Android app, which is installed already. -->
    {#if !IS_ANDROID_APP}
    <div class="setting-group">
      <button
        class="packs-button install-button"
        on:click={installApp}
        disabled={!installReady}
      >
        <span class="icon">{#if installedApp}<CheckCircle size={22} weight="bold" />{:else}<DownloadSimple size={22} weight="bold" />{/if}</span>
        <span class="text">{installedApp ? "App installed" : "Install app"}</span>
      </button>
      <p class="install-hint">{installHint}</p>
    </div>
    {/if}

    <!-- Tutorial Mode keeps its own on/off (tutorial/state.ts), outside the
         settings payload, so it never syncs between devices. -->
    <div class="setting-group">
      <label class="checkbox-label">
        <input
          type="checkbox"
          checked={$tutorial.on}
          on:change={(e) => tutorial.setOn(e.currentTarget.checked)}
        />
        <span class="label-text">Tutorial Mode</span>
      </label>
    </div>

    <div class="setting-group">
      <label>
        <span class="label-text">Time zone</span>
        <select bind:value={timezone}>
          {#each TIMEZONE_OPTIONS as opt}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={navBarClock} />
        <span class="label-text">Show the time and date in the top bar</span>
      </label>
    </div>

    <div class="setting-group">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={allowRotation} />
        <span class="label-text">Allow screen rotation</span>
      </label>
    </div>

    <!-- Android app on a folding phone only (lib/frontScreen.ts). -->
    {#if IS_ANDROID_APP && phoneFoldsHere}
      <div class="setting-group">
        <label class="checkbox-label">
          <input type="checkbox" checked={frontScreenJump} on:change={frontScreenJumpChanged} />
          <span class="label-text">Jump to the front screen</span>
        </label>
        <p class="section-description il-hint">
          Close the phone while irisBible is open and it opens again on the front
          screen, where you were. It stays ahead of the lock screen until you leave
          irisBible or the screen goes dark. While Read Aloud is reading, the phone
          just goes dark and the reading carries on.
        </p>
      </div>
    {/if}
  </SettingsSection>

  <SettingsSection title="Privacy" summary={privacySummary} bind:open={openSections.privacy}>
    <span slot="icon"><LockSimple size={16} weight="bold" /></span>

    <div class="setting-group">
      <label class="checkbox-label">
        <input
          type="checkbox"
          checked={journalLockOn}
          disabled={journalLockOn ? !$journalLock.unlocked : !$userProfileStore.isSignedIn}
          on:click|preventDefault={toggleJournalLock}
        />
        <span class="label-text">Journal lock</span>
      </label>
      <p class="section-description il-hint">
        Asks for your {IS_ANDROID_APP ? 'fingerprint' : 'fingerprint or face'} before the Journal opens, and scrambles
        your journal on this device and in the cloud.
        {#if !journalLockOn && !$userProfileStore.isSignedIn}
          Sign in to turn it on; the lock is kept with your account.
        {/if}
      </p>
    </div>

    {#if journalLockOn}
      <div class="setting-group">
        <label>
          <span class="label-text">Lock again after</span>
          <select bind:value={relockMs} on:change={() => setRelockAfterMs(relockMs)}>
            {#each RELOCK_OPTIONS as opt}
              <option value={opt.ms}>{opt.label}</option>
            {/each}
          </select>
        </label>
      </div>

      <div class="setting-group">
        <JournalLockManage on:dialog={(e) => (lockDialog = e.detail)} />
      </div>
    {/if}
  </SettingsSection>

  {#if lockDialog}
    <JournalLockDialog kind={lockDialog} on:close={() => (lockDialog = null)} />
  {/if}

  <SettingsSection
    title="Storage &amp; updates"
    summary={storageSummary}
    dot={$checkupDot}
    bind:open={openSections.storage}
    on:toggle={storageHeaderTapped}
  >
    <span slot="icon"><Package size={16} weight="bold" /></span>

    <!-- This device -->
    <div class="sub-block">
      <h3>This device</h3>
      <div class="storage-facts">
        <span>Space used: <strong>{storageUsed || "Measuring…"}</strong></span>
        <span>Last updated: <strong>{lastUpdated}</strong></span>
      </div>
    </div>

    <!-- Updates -->
    <div class="sub-block divided">
      <h3>Updates</h3>
      <button
        class="check-update-button"
        on:click={checkForUpdates}
        disabled={checkingUpdate || clearing}
      >
        <span class="icon"><CloudArrowDown size={22} weight="bold" /></span>
        <span class="text">{checkingUpdate ? 'Checking...' : 'Check for updates'}</span>
      </button>
      {#if IS_ANDROID_APP}
        <p class="section-description" style="margin: 8px 0 0; opacity: 0.75">irisBible {appVersionName}</p>
      {/if}
      <!-- Reloads onto a new service worker, which the Android app has none of. -->
      {#if !IS_ANDROID_APP}
        <label class="auto-check-toggle">
          <input type="checkbox" bind:checked={autoCheckUpdates} />
          <span class="toggle-label">Auto-check on open</span>
        </label>
      {/if}
      <!-- Every missing pack, pack update and voice, in one tap. The Android
           app comes with all of them and keeps them current itself. -->
      {#if !IS_ANDROID_APP}
        <PacksCheckup />
      {/if}
    </div>
  </SettingsSection>

  <!-- Hidden until the Storage & Updates header is tapped ten times in ten
       seconds, then kept on this device until Hide Dev Options. -->
  {#if $devOptionsUnlocked}
    <SettingsSection title="Dev Options" summary={devSummary} bind:open={openSections.devOptions}>
      <span slot="icon"><Wrench size={16} weight="bold" /></span>

      <!-- Every pack in one list. Day to day, packs are downloaded where
           they're needed: the translation list and each feature offer their own. -->
      <div class="sub-block">
        <h3>Pack management</h3>
        <p class="section-description">
          Install, remove and repair every pack and Read Aloud voice in one place.
        </p>
        <button class="packs-button" on:click={openPacksPane}>
          <span class="icon"><Package size={22} weight="bold" /></span>
          <span class="text">Manage Packs</span>
          <span class="arrow"><ArrowRight size="1em" weight="bold" /></span>
        </button>
      </div>

      <div class="sub-block divided">
        <h3>Cache</h3>
        <p class="section-description">
          Clears all cached data including packs, service workers, and databases. Use this if packs aren't installing or the app is stuck with old data.
        </p>
        <button
          class="clear-cache-button"
          on:click={clearCacheAndReload}
          disabled={clearing || checkingPending || checkingUpdate}
        >
          <span class="icon"><Trash size={22} weight="bold" /></span>
          <span class="text">{checkingPending ? 'Checking…' : clearing ? 'Clearing...' : 'Clear cache & reload'}</span>
        </button>
      </div>

      <div class="sub-block divided">
        <h3>Debug console</h3>
        <label class="auto-check-toggle">
          <input
            type="checkbox"
            checked={$showEruda}
            on:change={(e) => showEruda.set(e.currentTarget.checked)}
          />
          <span class="toggle-label">Show the eruda button</span>
        </label>
        <p class="section-description dev-note">
          Eruda reads the app's logs on a phone. It runs either way, so it has
          already caught everything since launch; this only shows its button.
        </p>
      </div>

      <div class="sub-block divided">
        <button class="hide-dev-button" on:click={putDevOptionsAway}>Hide Dev Options</button>
        <p class="section-description dev-note">
          Also hides the eruda button. Tap Storage &amp; updates ten times to bring them back.
        </p>
      </div>
    </SettingsSection>
  {/if}
</div>

<style>
  .settings-pane {
    padding: 0 20px 20px;
    color: #e0e0e0;
  }

  h2 {
    font-size: 1.5rem;
    margin: 0 0 1.25rem;
    /* The title shares its row with the pane's close X (Pane.svelte). */
    display: flex;
    align-items: center;
    min-height: calc(40px * var(--bar-scale, 1));
    padding-right: calc(40px * var(--bar-scale, 1));
    color: #f0f0f0;
    font-weight: 600;
  }

  .header-icon {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-right: 6px;
    color: #431407;
    background: radial-gradient(circle, #7dd3fc 0%, #7dd3fc 20%, #431407 100%);
    border-radius: 6px;
    padding: 4px;
    position: relative;
  }
  .icon-overlay {
    position: absolute;
    top: 0; right: 0; bottom: 0; left: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: white;
    line-height: 0;
  }
  :global(.header-icon > svg) {
    filter: drop-shadow(0 0 2px #431407) drop-shadow(0 0 2px #431407);
  }

  /* Tighter than it used to be: an expanded section should not itself be a
     scroll marathon. */
  .setting-group {
    margin-bottom: 1.25rem;
  }

  .setting-group:last-child {
    margin-bottom: 0;
  }

  .setting-group label {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .checkbox-label {
    flex-direction: row !important;
    align-items: center;
    gap: 0.75rem !important;
    cursor: pointer;
  }

  .checkbox-label input[type="checkbox"] {
    width: 20px;
    height: 20px;
    cursor: pointer;
    accent-color: #667eea;
  }

  .label-text {
    font-size: 0.95rem;
    color: #ccc;
    font-weight: 500;
  }

  /* Ends and center of the reading-speed slider. The middle label is the point:
     1.0 is the center of the range, not a value buried off to one side. */
  .speed-ticks {
    display: flex;
    justify-content: space-between;
    margin-top: 0.25rem;
    font-size: 0.75rem;
    color: #888;
  }

  .speed-normal {
    color: #aaa;
    font-weight: 500;
  }

  /* ── Custom theme panel ─────────────────────────────────────────────── */
  .custom-panel {
    margin: -1rem 0 2rem;
    padding: 1rem;
    border: 1px solid #3a3a3a;
    border-radius: 8px;
    background: #202020;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .cp-intro {
    font-size: 0.8rem;
    color: #999;
    line-height: 1.5;
    margin: 0;
  }

  .cp-field {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .cp-tabbed {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }

  .cp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .cp-sub {
    font-size: 0.78rem;
    font-weight: 600;
    color: #999;
  }

  .cp-note {
    font-size: 0.78rem;
    color: #8f8f8f;
    line-height: 1.45;
    margin: 0;
  }

  .cp-save,
  .cp-edit {
    flex: none;
    padding: 6px 12px;
    background: #2f2f2f;
    border: 1px solid #4a4a4a;
    border-radius: 6px;
    color: #ddd;
    font-size: 0.78rem;
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s, opacity 0.15s;
  }
  .cp-save:hover:not(:disabled),
  .cp-edit:hover:not(:disabled) { border-color: #667eea; background: #353535; }
  .cp-save:disabled,
  .cp-edit:disabled { opacity: 0.35; cursor: default; }
  .cp-edit.on { border-color: #667eea; color: #9aa9f5; }

  .cp-presets {
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    gap: 6px;
  }

  .cp-swatch {
    aspect-ratio: 1;
    min-height: 24px;
    border: 1px solid #4a4a4a;
    border-radius: 5px;
    padding: 0;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.12s, border-color 0.12s;
  }
  .cp-swatch:hover { transform: scale(1.12); border-color: #667eea; }
  .cp-swatch.removing { border-color: #e05252; }
  .cp-swatch.empty {
    background: #262626;
    border-style: dashed;
    border-color: #3a3a3a;
    cursor: default;
  }
  .cp-swatch.empty:hover { transform: none; border-color: #3a3a3a; }

  .cp-x {
    font-size: 15px;
    font-weight: 700;
    line-height: 1;
    color: #fff;
    text-shadow: 0 0 3px rgba(0, 0, 0, 0.9);
  }

  .cp-preview {
    padding: 14px 16px;
    border: 1px solid #3a3a3a;
    border-radius: 6px;
    transition: background 0.15s, color 0.15s;
  }

  .cp-vnum {
    font-size: 0.5em;
    vertical-align: super;
    margin-right: 0.15em;
    opacity: 0.6;
  }

  .cp-warn {
    font-size: 0.78rem;
    color: #e0a94a;
    line-height: 1.45;
    margin: 0;
  }

  select {
    width: 100%;
    padding: 0.75rem;
    background: #1a1a1a;
    border: 1px solid #444;
    border-radius: 6px;
    color: #e0e0e0;
    font-size: 0.95rem;
    cursor: pointer;
    transition: border-color 0.2s;
  }

  select:hover {
    border-color: #667eea;
  }

  select:focus {
    outline: none;
    border-color: #667eea;
    box-shadow: 0 0 0 3px rgba(102, 126, 234, 0.1);
  }

  input[type="range"] {
    width: 100%;
    height: 6px;
    background: #3a3a3a;
    border-radius: 3px;
    outline: none;
    -webkit-appearance: none;
    appearance: none;
  }

  input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 18px;
    height: 18px;
    background: #667eea;
    border-radius: 50%;
    cursor: pointer;
    transition: all 0.2s;
  }

  input[type="range"]::-webkit-slider-thumb:hover {
    background: #7e8ff0;
    transform: scale(1.1);
  }

  input[type="range"]::-moz-range-thumb {
    width: 18px;
    height: 18px;
    background: #667eea;
    border-radius: 50%;
    cursor: pointer;
    border: none;
    transition: all 0.2s;
  }

  input[type="range"]::-moz-range-thumb:hover {
    background: #7e8ff0;
    transform: scale(1.1);
  }

  .sub-block h3 {
    margin: 0 0 0.4rem 0;
    font-size: 0.95rem;
    font-weight: 600;
    color: #ccc;
  }

  /* Related concerns inside one section (this device, then updates), split
     by a hairline rather than by competing colored cards. */
  .sub-block.divided {
    margin-top: 1.5rem;
    padding-top: 1.25rem;
    border-top: 1px solid #333;
  }

  .section-description {
    margin: 0 0 1.5rem 0;
    color: #aaa;
    font-size: 0.9rem;
    line-height: 1.5;
  }

  .packs-button {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    border: none;
    border-radius: 6px;
    color: white;
    font-size: 1rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s;
    box-shadow: 0 2px 8px rgba(102, 126, 234, 0.3);
  }

  .packs-button:hover {
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(102, 126, 234, 0.4);
  }

  /* Manage Packs' affordance, minus the arrow: this one acts here rather than
     opening anything. Grayed out when there is nothing to tap. */
  .install-button {
    font-size: 0.9rem;
  }

  .install-button:disabled {
    opacity: 0.5;
    cursor: default;
    box-shadow: none;
  }

  .install-button:disabled:hover {
    transform: none;
    box-shadow: none;
  }

  .install-hint {
    margin: 0.5rem 0 0;
    font-size: 0.8rem;
    line-height: 1.45;
    color: #999;
  }

  .voice-label {
    border-radius: 8px;
    transition: box-shadow 0.4s;
  }

  .voice-label.spotlit {
    box-shadow: 0 0 0 6px rgba(230, 184, 74, 0.12), 0 0 0 7px rgba(230, 184, 74, 0.6);
  }

  .no-voices {
    margin: 0.75rem 0 0.5rem;
    font-weight: 600;
  }
  .voices-button {
    margin-bottom: 0.5rem;
  }
  .voices-button:disabled {
    opacity: 0.75;
    cursor: default;
  }
  .voices-button-small {
    margin-top: 0.5rem;
    font-size: 0.85rem;
  }
  .add-voice-button {
    margin-bottom: 0;
  }
  .add-voice-hint {
    margin-bottom: 0.75rem;
  }
  /* Same affordance as Manage Packs, but sitting inside the Read Aloud group. */
  .alarm-button {
    margin-top: 1rem;
    font-size: 0.9rem;
  }
  .alarm-button .text {
    text-align: left;
    flex: 1;
  }

  .packs-button:active {
    transform: translateY(0);
  }

  .packs-button .icon {
    display: flex;
  }

  .packs-button .text {
    flex: 1;
    text-align: left;
  }

  .packs-button .arrow {
    font-size: 1.2rem;
    opacity: 0.7;
  }

  .check-update-button {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem;
    margin-bottom: 0.75rem;
    background: linear-gradient(135deg, #1565c0 0%, #0288d1 100%);
    border: none;
    border-radius: 6px;
    color: white;
    font-size: 1rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s;
    box-shadow: 0 2px 8px rgba(2, 136, 209, 0.3);
  }

  .check-update-button:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(2, 136, 209, 0.4);
  }

  .check-update-button:active:not(:disabled) {
    transform: translateY(0);
  }

  .check-update-button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .check-update-button .icon {
    display: flex;
  }

  .check-update-button .text {
    flex: 1;
    text-align: left;
  }

  .auto-check-toggle {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.75rem;
    cursor: pointer;
    color: #b0b0b0;
    font-size: 0.9rem;
  }

  .auto-check-toggle input[type="checkbox"] {
    width: 1.1rem;
    height: 1.1rem;
    cursor: pointer;
    accent-color: #0288d1;
  }

  .toggle-label {
    user-select: none;
  }

  .dot-colors {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 0.6rem 0 0.25rem;
  }

  .dot-color {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 50%;
    background: none;
    cursor: pointer;
  }

  .dot-color.selected {
    border-color: #f0f0f0;
  }

  .dot-color-fill {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--swatch);
  }

  /* A stand-in for the gear, so the size can be judged where it will sit. */
  .dot-preview {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    padding: 0 6px;
  }

  .dot-preview-gear {
    position: relative;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    background: radial-gradient(circle, #c0c0c0 0%, #c0c0c0 20%, #000000 100%);
  }

  .storage-facts {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    color: #aaa;
    font-size: 0.9rem;
  }

  .storage-facts strong {
    color: #e0e0e0;
    font-weight: 600;
  }

  .dev-note {
    margin: 0.5rem 0 0;
    font-size: 0.8rem;
  }

  .hide-dev-button {
    width: 100%;
    padding: 0.75rem 1rem;
    background: transparent;
    border: 1px solid #444;
    border-radius: 6px;
    color: #ccc;
    font-size: 0.95rem;
    font-weight: 600;
    cursor: pointer;
  }

  .hide-dev-button:hover {
    background: rgba(255, 255, 255, 0.05);
  }

  .clear-cache-button {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem;
    background: linear-gradient(135deg, #f44336 0%, #e91e63 100%);
    border: none;
    border-radius: 6px;
    color: white;
    font-size: 1rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s;
    box-shadow: 0 2px 8px rgba(244, 67, 54, 0.3);
  }

  .clear-cache-button:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(244, 67, 54, 0.4);
  }

  .clear-cache-button:active:not(:disabled) {
    transform: translateY(0);
  }

  .clear-cache-button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .clear-cache-button .icon {
    display: flex;
  }

  .clear-cache-button .text {
    flex: 1;
    text-align: left;
  }

  /* ── Phone portrait (≤480px) ── */
  @media (max-width: 480px) {
    .settings-pane {
      padding: 0 12px 12px;
    }

    h2 {
      font-size: 1.1rem;
      margin-bottom: 0.75rem;
    }

    label {
      margin-bottom: 0.3rem;
      font-size: 0.85rem;
    }

    select,
    input[type="range"] {
      padding: 0.45rem 0.5rem;
      margin-bottom: 0.6rem;
      font-size: 0.85rem;
    }

    button {
      padding: 0.5rem;
      margin-bottom: 0.6rem;
      font-size: 0.85rem;
    }

    /* A side pane opens at 75% on a phone (paneStore.ts), so a 390px screen
       leaves roughly 270px of content. Ten swatches across that would be 21px
       each — under any sane touch target — so they wrap to two rows of five. */
    .cp-presets {
      grid-template-columns: repeat(5, 1fr);
    }

    /* The blanket `button` rule above would give every swatch 0.5rem of
       padding and a bottom margin, which breaks the grid. */
    .cp-swatch {
      padding: 0;
      margin-bottom: 0;
    }

    .custom-panel {
      padding: 0.75rem;
      gap: 1rem;
    }

    .cp-save,
    .cp-edit {
      margin-bottom: 0;
    }
  }
</style>

<script lang="ts">
  /**
   * "Play this reading" — one tap, every passage of the day in plan order,
   * then silence.
   *
   * Both plan cards use this: the Reading Plan modal's today-card and Profile →
   * Reading. Each card is already showing a particular day — often an overdue
   * one — so it hands that day in, and the button plays exactly what the card
   * lists. With no day given it falls back to working one out from storage.
   *
   * Voice download lives here for the same reason it lives in TtsPlayer: the
   * card you tapped is the one that should show the prompt.
   */
  import {
    isTtsSupported,
    isVoiceInstalled,
    downloadVoice,
    getVoiceInfo,
    unlockTtsAudio,
    voiceToOffer,
    isVoiceDownloading,
    adoptVoice,
  } from '../adapters/tts.js';
  import { getTtsSettings } from '../adapters/settings.js';
  import { readingState, readingSource, isPreparing } from '../lib/tts/readingEngine';
  import { getTodayPlaylist, buildPlaylistForDay, playPlanPlaylist, type PlanPlaylist } from '../lib/tts/planPlaylist';
  import type { PlanDay } from '../lib/planMaker/engine';
  import BrandSpinner from './BrandSpinner.svelte';
  import { SpeakerHigh } from 'phosphor-svelte';

  /** Close the modal once playback is under way. */
  export let onStarted: (() => void) | null = null;
  /** The plan the card is showing, if it knows. */
  export let planId: string | null = null;
  /** The day the card is showing — played as-is, with no second guess. */
  export let day: PlanDay | null = null;
  export let label = 'Play this reading';
  /** Look like the buttons around it, instead of its own purple. */
  export let plain = false;

  type Local = 'idle' | 'voice-needed' | 'downloading' | 'error';
  let local: Local = 'idle';
  let errorMsg = '';
  let downloadPct = 0;
  let pressing = false;

  /** The voice this tap reads with or offers — Heart on a device with no voices yet. */
  let voiceId = '';
  $: voiceSizeMB = getVoiceInfo(voiceId)?.approxSizeMB ?? 64;
  $: voiceLabel = getVoiceInfo(voiceId)?.label.replace(/ \(.*\)$/, '') ?? 'voice';
  // Plain text in the floating player is not this button's reading.
  $: isLive = $readingSource.kind === 'bible' && ($readingState === 'playing' || $readingState === 'paused');

  /**
   * Hand the day to the engine.
   *
   * The playlist is read before this — building it is an await, and the engine
   * has to be called from inside the tap. `unlockTtsAudio` at the top of the
   * handler is what actually buys that: once the element is unlocked, every
   * later programmatic play is allowed, including handoffs with the screen off.
   */
  function play(playlist: PlanPlaylist): void {
    playPlanPlaylist(playlist);
    onStarted?.();
  }

  /** The card's own day where there is one, otherwise whatever storage says. */
  async function resolvePlaylist(): Promise<PlanPlaylist | null> {
    if (planId && day) return buildPlaylistForDay(planId, day);
    return getTodayPlaylist();
  }

  async function handleClick(): Promise<void> {
    // Synchronously, before any await — this is the unlock that iOS counts.
    unlockTtsAudio();

    local = 'idle';
    errorMsg = '';
    pressing = true;

    try {
      const playlist = await resolvePlaylist();
      if (!playlist) {
        local = 'error';
        errorMsg = 'Nothing to read here.';
        return;
      }
      voiceId = await voiceToOffer(getTtsSettings().voiceId);
      if (!(await isVoiceInstalled(voiceId))) {
        // Already coming in (the first-launch download): wait on it.
        if (isVoiceDownloading(voiceId)) {
          await handleDownloadVoice();
          return;
        }
        local = 'voice-needed';
        return;
      }
      adoptVoice(voiceId);
      play(playlist);
    } catch (e: any) {
      local = 'error';
      errorMsg = e?.message ?? 'Could not start reading.';
    } finally {
      pressing = false;
    }
  }

  async function handleDownloadVoice(): Promise<void> {
    local = 'downloading';
    downloadPct = 0;
    try {
      await downloadVoice(voiceId, (p) => {
        downloadPct = p.total > 0 ? Math.round((100 * p.loaded) / p.total) : 0;
      });
    } catch (e: any) {
      local = 'error';
      errorMsg = e?.message ?? 'Voice download failed.';
      return;
    }
    local = 'idle';
    adoptVoice(voiceId);
    const playlist = await resolvePlaylist();
    if (playlist) play(playlist);
  }
</script>

{#if isTtsSupported()}
  {#if local === 'voice-needed'}
    <button type="button" class:play-today-btn={!plain} on:click={handleDownloadVoice}>
      Download {voiceLabel} (~{voiceSizeMB} MB)
    </button>
  {:else if local === 'downloading'}
    <span class="play-today-note"><BrandSpinner size={14} /> Downloading {voiceLabel}… {downloadPct}%</span>
  {:else if local === 'error'}
    <button type="button" class:play-today-btn={!plain} class:is-error={!plain} on:click={() => (local = 'idle')} title={errorMsg}>
      {errorMsg} — dismiss
    </button>
  {:else if pressing || (isLive && $isPreparing)}
    <span class="play-today-note"><BrandSpinner size={14} /> Starting…</span>
  {:else}
    <button type="button" class:play-today-btn={!plain} on:click={handleClick} title="Read this whole reading aloud">
      <SpeakerHigh size={15} weight="bold" class="ph-inline" /> {label}
    </button>
  {/if}
{/if}

<style>
  .play-today-btn {
    background: rgba(157, 122, 245, 0.14);
    border: 1px solid rgba(157, 122, 245, 0.45);
    color: #cbb8ff;
    border-radius: 8px;
    padding: 7px 13px;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
  }
  .play-today-btn:hover {
    background: rgba(157, 122, 245, 0.24);
    border-color: rgba(157, 122, 245, 0.7);
  }
  .play-today-btn.is-error {
    background: rgba(245, 122, 122, 0.14);
    border-color: rgba(245, 122, 122, 0.45);
    color: #ffc2c2;
  }

  .play-today-note {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    color: #9a90b5;
    font-style: italic;
  }
</style>

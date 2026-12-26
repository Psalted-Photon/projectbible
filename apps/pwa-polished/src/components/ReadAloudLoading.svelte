<script lang="ts">
  /**
   * What Read Aloud shows while it gets ready: how far along it is, about how
   * long is left when that is a while, and a way to a lighter voice. It is the
   * same card for scripture and for plain text, and it goes the moment the
   * reading speaks.
   *
   * The engine waits until it can read without stopping, which is seconds on
   * most phones and can be minutes where the voice is slower than speech
   * (lib/tts/readingEngine.ts, bank).
   */
  import { onDestroy } from 'svelte';
  import { portal } from '../lib/portal';
  import { byHeartGame } from '../lib/byHeart/game';
  import { paneStore, openVoiceSettings } from '../stores/paneStore';
  import { readingPrep } from '../lib/tts/readingEngine';
  import BrandSpinner from './BrandSpinner.svelte';

  /** Less than this left isn't worth saying. */
  const SAY_LEFT_ABOVE_S = 15;

  let now = Date.now();
  let ticker: ReturnType<typeof setInterval> | null = null;
  /** The furthest it has got. A new estimate never moves the bar back. */
  let shown = 0;
  let from: number | null = null;

  $: visible = !!$readingPrep && !$byHeartGame;
  $: if (visible && !ticker) {
    now = Date.now();
    ticker = setInterval(() => (now = Date.now()), 250);
  } else if (!visible && ticker) {
    stopTicking();
  }

  $: measure($readingPrep, now);
  function measure(prep: typeof $readingPrep, at: number): void {
    if (!prep || prep.from !== from) {
      from = prep?.from ?? null;
      shown = 0;
    }
    if (!prep || prep.from === null || prep.until === null) return;
    const whole = Math.max(1, prep.until - prep.from);
    shown = Math.max(shown, Math.min(0.99, Math.max(0, (at - prep.from) / whole)));
  }

  $: timed = !!$readingPrep && $readingPrep.until !== null;
  $: secondsLeft = $readingPrep?.until ? Math.max(0, ($readingPrep.until - now) / 1000) : 0;
  $: left =
    secondsLeft < SAY_LEFT_ABOVE_S
      ? ''
      : secondsLeft < 55
        ? `about ${Math.ceil(secondsLeft / 10) * 10} seconds`
        : secondsLeft < 90
          ? 'about a minute'
          : `about ${Math.round(secondsLeft / 60)} minutes`;

  // Settings is already open: the voice is right there to change.
  $: settingsOpen = $paneStore.some((p) => p.isOpen && p.type === 'settings');

  function stopTicking(): void {
    if (ticker) clearInterval(ticker);
    ticker = null;
  }
  onDestroy(stopTicking);
</script>

{#if visible && $readingPrep}
  <div use:portal class="ral themed" role="region" aria-label="Read Aloud is getting ready">
    <div class="line">
      <BrandSpinner size={18} />
      <span class="what">
        {#if timed}
          Getting ready to read… {Math.round(shown * 100)}%
          {#if left}<span class="left">{left}</span>{/if}
        {:else}
          Loading the voice…
        {/if}
      </span>
    </div>
    <div
      class="track"
      role="progressbar"
      aria-label="Getting ready to read"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={timed ? Math.round(shown * 100) : undefined}
    >
      <span class="bar" style="transform: scaleX({timed ? shown : 0});"></span>
    </div>
    {#if $readingPrep.lighterVoice && !settingsOpen}
      <button type="button" class="lighter" on:click={openVoiceSettings}>Switch to lighter voice</button>
    {/if}
  </div>
{/if}

<style>
  /* Colored like the floating players (FloatingTtsPlayer.svelte). */
  .ral {
    position: fixed;
    left: 50%;
    /* Clear of the pack card, which sits at the very bottom (PackRunCard). */
    bottom: calc(env(safe-area-inset-bottom, 0px) + 84px);
    transform: translateX(-50%);
    /* With the players: over full-screen views, under notices and questions. */
    z-index: 10055;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(calc(100vw - 32px), 300px);
    box-sizing: border-box;
    padding: 12px 14px;
    background: var(--reader-bg, #1c1c1e);
    color: var(--reader-text, rgba(255, 255, 255, 0.92));
    border: 1px solid rgba(127, 127, 127, 0.25);
    border-radius: 14px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  }

  .line {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .what {
    font-size: 0.88rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }

  .left {
    display: block;
    font-size: 0.76rem;
    opacity: 0.65;
  }

  .track {
    height: 3px;
    border-radius: 2px;
    background: rgba(127, 127, 127, 0.25);
    overflow: hidden;
  }

  .bar {
    display: block;
    height: 100%;
    background: #e6b84a;
    transform-origin: left;
    transition: transform 0.25s linear;
  }

  .lighter {
    min-height: 36px;
    padding: 0 14px;
    border: 1px solid #e6b84a;
    border-radius: 8px;
    background: transparent;
    color: #e6b84a;
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
  }

  .lighter:hover {
    background: rgba(230, 184, 74, 0.12);
  }
</style>

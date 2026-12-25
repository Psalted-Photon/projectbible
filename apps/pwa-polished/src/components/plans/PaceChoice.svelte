<script lang="ts">
  /** Whose reading speed the minutes go by, and the way in to the speed test. */
  import { Timer } from 'phosphor-svelte';
  import { paceOf, wordsAMinute, type Pace } from '../../lib/planMaker/stats';

  export let pace: Pace;
  /** The reader's own words a minute, or null before the test. */
  export let speed: number | null;
  export let onPace: (pace: Pace) => void;
  export let onTime: () => void;

  $: words = pace === 'mine' ? speed : Math.round(wordsAMinute(paceOf(pace, speed)) / 10) * 10;
</script>

<div class="field">
  <span class="label">Minutes are for</span>
  <div class="segs" role="group" aria-label="Minutes are for">
    <button type="button" aria-pressed={pace === 'aloud'} on:click={() => onPace('aloud')}>Read Aloud</button>
    <button type="button" aria-pressed={pace === 'silent'} on:click={() => onPace('silent')}>Reading silently</button>
    {#if speed}<button type="button" aria-pressed={pace === 'mine'} on:click={() => onPace('mine')}>My speed</button>{/if}
  </div>
  <p class="note">
    {#if pace === 'mine'}You read {words} words a minute.{:else}About {words} words a minute{pace === 'silent' ? ', a typical reading speed' : ''}.{/if}
  </p>
  <button type="button" class="time" on:click={onTime}><Timer size={17} weight="bold" /> {speed ? 'Time my reading again' : 'Time my reading'}</button>
</div>

<style>
  .time { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 8px; }
</style>

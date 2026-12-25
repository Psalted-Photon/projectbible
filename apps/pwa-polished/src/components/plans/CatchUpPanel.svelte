<script lang="ts">
  /** Falling behind: four ways to catch up, each shown worked out before you choose. */
  import { Minus, Plus } from 'phosphor-svelte';
  import { bookInk } from '../../lib/bibleData';
  import { joinReadings, type PlanDay } from '../../lib/planMaker/engine';
  import { CATCH_UP_WAYS, catchUp, type CatchUpWay } from '../../lib/planMaker/catchUp';
  import { dayChars, dayReadings, hasReading } from '../../lib/planMaker/stats';
  import { count, dayDate, minutesText, passageText, shortDate } from '../../lib/planMaker/words';

  export let days: PlanDay[];
  export let tracks: number;
  export let weekdays: boolean[];
  export let today: string;
  /** Characters a minute. */
  export let pace: number;
  export let onUse: (days: PlanDay[]) => void;
  /** Given once a catch-up has been used and can still be taken back. */
  export let onUndo: (() => void) | null = null;

  let way: CatchUpWay = 'balance';
  let perDay = 3;

  $: missedDays = days.filter((day) => day.date < today && dayReadings(day).some((reading) => !reading.done));
  $: missed = missedDays.flatMap((day) => dayReadings(day).filter((reading) => !reading.done));
  $: results = missed.length
    ? CATCH_UP_WAYS.map((item) => {
        const made = catchUp(days, today, item.id, { perDay, weekdays, tracks });
        const ahead = made.filter((day) => day.date >= today && hasReading(day));
        const loads = ahead.map((day) => dayChars(day) / pace);
        return {
          ...item,
          days: made,
          finish: ahead.length ? ahead[ahead.length - 1].date : today,
          average: loads.reduce((a, b) => a + b, 0) / Math.max(1, loads.length),
          heaviest: Math.max(0, ...loads),
          changed: ahead.filter((day) => dayReadings(day).some((reading) => reading.moved && !reading.done)),
        };
      })
    : [];
  $: chosen = results.find((result) => result.id === way);
</script>

{#if !missed.length}
  <p>You're all caught up.</p>
  {#if onUndo}<button type="button" class="undo" on:click={onUndo}>Undo the catch-up</button>{/if}
{:else}
  <p class="lead">You missed {count(missedDays.length, 'day')}: {count(missed.length, 'reading')}, about {minutesText(missed.reduce((sum, r) => sum + r.chars, 0) / pace)}.</p>
  <div class="ways">
    {#each results as result}
      <button type="button" aria-pressed={way === result.id} on:click={() => (way = result.id)}>
        <b>{result.label}</b>
        <span class="small">{result.about}</span>
        <span class="small">Finishes {shortDate(result.finish)}. Days average {minutesText(result.average)}, up to {minutesText(result.heaviest)}.</span>
      </button>
    {/each}
  </div>

  {#if way === 'spread' || way === 'own'}
    <div class="row per">
      <span>Missed readings a day, at most</span>
      <button type="button" aria-label="Fewer" disabled={perDay <= 1} on:click={() => perDay--}><Minus size={16} weight="bold" /></button>
      <b>{perDay}</b>
      <button type="button" aria-label="More" disabled={perDay >= 10} on:click={() => perDay++}><Plus size={16} weight="bold" /></button>
    </div>
  {/if}

  {#if chosen}
    <h3 class="moves">What moves where</h3>
    <ul class="plain">
      {#each chosen.changed.slice(0, 6) as day}
        <li>
          <span class="soft small">{dayDate(day.date)}, now {minutesText(dayChars(day) / pace)}</span>
          {#each joinReadings(dayReadings(day).filter((reading) => reading.moved && !reading.done)) as passage}
            <div class="ref" style={bookInk(passage.book)}>{passageText(passage)}</div>
          {/each}
        </li>
      {/each}
    </ul>
    {#if chosen.changed.length > 6}<p class="soft small">And {count(chosen.changed.length - 6, 'more day')}.</p>{/if}
    <button type="button" class="main use" on:click={() => chosen && onUse(chosen.days)}>{chosen.label}</button>
  {/if}
{/if}

<style>
  .lead { margin-bottom: 12px; }
  .ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px; }
  .ways button { display: flex; flex-direction: column; gap: 4px; text-align: left; padding: 10px 12px; }
  .per { margin-top: 12px; }
  .per b { min-width: 24px; text-align: center; font-size: 17px; }
  .moves.moves { margin: 18px 0 8px; }
  li + li { margin-top: 10px; }
  .use { margin-top: 14px; width: 100%; }
  .undo { margin-top: 12px; }
</style>

<script lang="ts">
  /** Every plan being read at once, or every finished one (`archive`). */
  import { bookInk } from '../../lib/bibleData';
  import type { Reading } from '../../lib/planMaker/engine';
  import { planBooks, type SavedPlan } from '../../lib/planMaker/saved';
  import { dayChars, dayReadings, dayToRead, nextDay, planProgress } from '../../lib/planMaker/stats';
  import { count, minutesText, number, passageText, shortDate } from '../../lib/planMaker/words';
  import PlanBand from './PlanBand.svelte';

  export let plans: SavedPlan[];
  export let today: string;
  /** Characters a minute. */
  export let perMinute: number;
  export let archive = false;
  export let onSelect: (id: string) => void = () => {};
  export let onOpen: (reading: Reading) => void = () => {};
  export let onRename: (id: string, name: string) => void = () => {};
  export let onDelete: (id: string) => void;

  let renaming = '';
  let confirming = '';

  $: rows = plans.map((saved) => {
    const { days } = saved.plan;
    const day = dayToRead(days, today) ?? nextDay(days, today);
    const progress = planProgress(days, today, perMinute);
    return {
      saved,
      progress,
      books: planBooks(saved.plan),
      next: day ? dayReadings(day).find((reading) => !reading.done) : undefined,
      minutes: progress.minutesRead + progress.minutesLeft,
    };
  });
  $: todayMinutes = plans.reduce(
    (sum, { plan }) => sum + plan.days.filter((day) => day.date === today).reduce((n, day) => n + dayChars(day), 0) / perMinute,
    0,
  );
  function rename(event: SubmitEvent, id: string) {
    const name = String(new FormData(event.currentTarget as HTMLFormElement).get('name') ?? '').trim();
    if (name) onRename(id, name);
    renaming = '';
  }
</script>

<div class="stack">
  {#if !archive && plans.length > 1}
    <p>{count(plans.length, 'plan')}, {todayMinutes ? `${minutesText(todayMinutes)} of reading set for today` : 'nothing set for today'}.</p>
  {/if}
  {#each rows as { saved, progress, books, next, minutes } (saved.id)}
    <section class="card">
      {#if renaming === saved.id}
        <form class="row" on:submit|preventDefault={(e) => rename(e, saved.id)}>
          <!-- svelte-ignore a11y_autofocus -->
          <input type="text" name="name" maxlength="80" aria-label="Plan name" value={saved.name} autofocus on:keydown={(e) => { if (e.key === 'Escape') { e.preventDefault(); renaming = ''; } }} />
          <button type="submit" class="main">Save</button>
          <button type="button" on:click={() => (renaming = '')}>Cancel</button>
        </form>
      {:else}
        <p class="big">{saved.name}</p>
      {/if}
      <div class="band"><PlanBand {books} share={progress.bookShare} height={14} /></div>
      {#if archive}
        <p class="soft">Finished {shortDate(saved.finished ?? today)}. {count(progress.daysTotal, 'day')}, {number(progress.versesRead)} verses, {number(progress.wordsRead)} words, {minutesText(minutes)}.</p>
        <p class="soft">Longest streak {count(progress.longestStreak, 'day')}</p>
      {:else}
        <p class="soft">{Math.floor(progress.percent)}% read. {number(progress.daysDone)} of {count(progress.daysTotal, 'day')}. Started {shortDate(saved.plan.days[0].date)}.</p>
        {#if next}
          <p>Next: <button type="button" class="ref open" style={bookInk(next.book)} on:click={() => next && onOpen(next)}>{passageText(next)}</button></p>
        {/if}
      {/if}
      <div class="row actions">
        {#if confirming === saved.id}
          <span>Delete this plan?</span>
          <button type="button" class="danger" on:click={() => { confirming = ''; onDelete(saved.id); }}>Yes, delete</button>
          <button type="button" on:click={() => (confirming = '')}>Keep it</button>
        {:else}
          {#if !archive}
            <button type="button" class="main" on:click={() => onSelect(saved.id)}>Open plan</button>
            <button type="button" on:click={() => (renaming = saved.id)}>Rename</button>
          {/if}
          <button type="button" on:click={() => (confirming = saved.id)}>Delete</button>
        {/if}
      </div>
    </section>
  {/each}
</div>

<style>
  .card .big { font-size: 19px; overflow-wrap: anywhere; }
  .band { margin: 10px 0; }
  .open { border: 0; padding: 0 4px; }
  .actions { margin-top: 10px; }
  form input { flex: 1 1 180px; width: auto !important; }
</style>

<script lang="ts">
  /** Every number about a plan before it starts. */
  import { getBookColor } from '../../lib/bibleData';
  import type { Plan } from '../../lib/planMaker/recipe';
  import type { PlanNumbers } from '../../lib/planMaker/stats';
  import { count, dayDate, minutesText, number, shortDate } from '../../lib/planMaker/words';
  import Milestones from './Milestones.svelte';

  export let plan: Plan;
  export let numbers: PlanNumbers;
  export let onPick: (index: number) => void;

  /** Days by length, in at most 14 bars. */
  $: bars = (() => {
    const { spread } = numbers;
    const size = Math.max(1, Math.ceil(spread.length / 14));
    const out: Array<{ label: string; days: number }> = [];
    for (let i = 0; i < spread.length; i += size) {
      const part = spread.slice(i, i + size);
      const last = part[part.length - 1].minutes;
      out.push({
        label: size === 1 || last === part[0].minutes ? `${last}` : `${part[0].minutes}–${last}`,
        days: part.reduce((sum, bin) => sum + bin.days, 0),
      });
    }
    return out;
  })();
  $: mostDays = Math.max(1, ...bars.map((bar) => bar.days));

  $: byTime = [...numbers.books].sort((a, b) => b.minutes - a.minutes);
  $: longest = byTime.slice(0, 8);
  $: mostInOne = numbers.books.reduce((a, b) => (!a || b.days > a.days ? b : a), null as PlanNumbers['books'][number] | null);
  $: inADay = numbers.books.filter((book) => book.days === 1).length;
  $: newBookDays = new Set(numbers.books.map((book) => book.first)).size;
  $: indexOf = (day: PlanNumbers['light']) => (day ? plan.days.indexOf(day) : -1);
</script>

<section class="card">
  <h2>The numbers</h2>
  <dl class="tiles">
    <div><dt>Whole plan</dt><dd>{minutesText(numbers.minutes)}</dd></div>
    <div><dt>Average day</dt><dd>{minutesText(numbers.average)}</dd></div>
    <div><dt>Reading days</dt><dd>{number(numbers.readingDays)}</dd></div>
    <div><dt>Books</dt><dd>{numbers.books.length}</dd></div>
    {#if numbers.chapters}<div><dt>Chapters</dt><dd>{number(numbers.chapters)}</dd></div>{/if}
    <div><dt>Verses</dt><dd>{number(numbers.verses)}</dd></div>
    <div><dt>Words</dt><dd>{number(numbers.words)}</dd></div>
    <div><dt>Verses a day</dt><dd>{number(numbers.verses / Math.max(1, numbers.readingDays))}</dd></div>
    <div><dt>Chapters split</dt><dd>{number(numbers.splitChapters)}</dd></div>
  </dl>
  <div class="row jumps">
    <button type="button" disabled={!numbers.light} on:click={() => onPick(indexOf(numbers.light))}>
      <span class="soft small">Lightest day</span>
      {#if numbers.light}{minutesText(numbers.lightMinutes)}, {dayDate(numbers.light.date)}{/if}
    </button>
    <button type="button" disabled={!numbers.heavy} on:click={() => onPick(indexOf(numbers.heavy))}>
      <span class="soft small">Heaviest day</span>
      {#if numbers.heavy}{minutesText(numbers.heavyMinutes)}, {dayDate(numbers.heavy.date)}{/if}
    </button>
  </div>
</section>

<section class="card">
  <h2>How long the days are</h2>
  <div class="bars" role="img" aria-label="Days by length: {bars.map((bar) => `${bar.days} days of ${bar.label} minutes`).join(', ')}">
    {#each bars as bar}
      <div class="bar" title="{count(bar.days, 'day')} of {bar.label} min">
        <span class="small">{bar.days || ''}</span>
        <i style="height:{(bar.days / mostDays) * 90}px"></i>
        <span class="soft small">{bar.label}</span>
      </div>
    {/each}
  </div>
  <p class="soft small axis">Minutes, with the number of days above each</p>
</section>

{#if plan.tracks.length > 1}
  <section class="card">
    <h2>Side by side</h2>
    <div class="scroll">
      <table>
        <thead>
          <tr><th></th><th>Time</th><th>Verses</th><th>Days with it</th><th>Days without</th><th>Split</th></tr>
        </thead>
        <tbody>
          {#each numbers.tracks as track}
            <tr>
              <th>{track.label}</th>
              <td>{minutesText(track.minutes)}</td>
              <td>{number(track.verses)}</td>
              <td>{number(track.days)}</td>
              <td>{number(track.emptyDays)}</td>
              <td>{number(track.splitChapters)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
{/if}

<section class="card">
  <h2>{numbers.books.length > 8 ? 'The 8 longest books' : 'The books'}</h2>
  <ul class="plain">
    {#each longest as book}
      <li class="book" title="{book.book}: {shortDate(book.first)} to {shortDate(book.last)}">
        <span>{book.book}</span>
        <span class="track"><i style="width:{(book.minutes / longest[0].minutes) * 100}%;background:{getBookColor(book.book)}"></i></span>
        <span class="soft small">{minutesText(book.minutes)}, {count(book.days, 'day')}</span>
      </li>
    {/each}
  </ul>
  <ul class="plain facts soft">
    {#if mostInOne && numbers.books.length > 1}<li>You're in {mostInOne.book === 'Psalm' ? 'Psalms' : mostInOne.book} on more days than any other book: {mostInOne.days}.</li>{/if}
    {#if inADay}<li>{count(inADay, 'book')} {inADay === 1 ? 'starts and finishes' : 'start and finish'} in a single day.</li>{/if}
    {#if numbers.books.length > 1}<li>You start a new book on {count(newBookDays, 'day')}.</li>{/if}
  </ul>
</section>

{#if numbers.milestones.length}
  <section class="card">
    <h2>Days to look forward to</h2>
    <Milestones milestones={numbers.milestones} />
  </section>
{/if}

<style>
  .jumps { margin-top: 14px; }
  .jumps button { flex: 1 1 140px; text-align: left; font-size: 14px; }
  .jumps span { display: block; }
  .bars { display: flex; align-items: flex-end; gap: 3px; }
  .bar { flex: 1 1 0; min-width: 0; max-width: 64px; display: flex; flex-direction: column; align-items: center; }
  .bar i { display: block; width: 100%; min-height: 1px; background: var(--soft); border-radius: 4px 4px 0 0; margin-bottom: 4px; }
  .axis { margin-top: 4px; }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; padding: 7px 0 7px 14px; border-top: 1px solid var(--line); font-weight: 400; white-space: nowrap; }
  thead th { border-top: 0; color: var(--soft); font-size: 13px; }
  th:first-child { text-align: left; padding-left: 0; }
  .book { display: grid; grid-template-columns: 96px minmax(0, 1fr) 128px; gap: 10px; align-items: center; font-size: 14px; min-height: 28px; }
  .book > :last-child { text-align: right; }
  .track { display: block; }
  .track i { display: block; height: 14px; border-radius: 0 4px 4px 0; }
  .facts { margin-top: 12px; font-size: 14px; }
</style>

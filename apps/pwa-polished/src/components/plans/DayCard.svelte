<script lang="ts">
  /**
   * One day's reading. Before a plan starts it shows the passages; in a plan
   * being read (`today` given) each chapter gets a tick box, with buttons to
   * read it, hear it and finish the day.
   */
  import { CaretLeft, CaretRight, Check, BookOpenText } from 'phosphor-svelte';
  import PlayTodayButton from '../PlayTodayButton.svelte';
  import { bookInk } from '../../lib/bibleData';
  import { joinReadings, type Reading } from '../../lib/planMaker/engine';
  import type { Plan } from '../../lib/planMaker/recipe';
  import { dayChars, dayReadings, dayStatus, hasReading } from '../../lib/planMaker/stats';
  import { count, longDate, minutesText, passageText } from '../../lib/planMaker/words';

  export let plan: Plan;
  export let index: number;
  /** Characters a minute. */
  export let pace: number;
  export let today: string | null = null;
  export let heading = '';
  export let onMove: (index: number) => void;
  export let onToggle: (readings: Reading[], done: boolean) => void = () => {};
  export let onOpen: (reading: Reading) => void = () => {};
  /** The plan's id, for reading the day aloud. */
  export let planId = '';
  /** Read Aloud has started. */
  export let onPlay: () => void = () => {};

  $: day = plan.days[index];
  $: total = plan.days.reduce((n, d) => (d.number ? n + 1 : n), 0);
  $: readings = dayReadings(day);
  $: left = readings.filter((reading) => !reading.done);
  $: status = today ? dayStatus(day, today) : null;
  const STATUS: Record<string, string> = { missed: 'Missed', done: 'Done', ahead: 'Done early', today: 'Today' };
  const charsOf = (list: Reading[]) => list.reduce((sum, reading) => sum + reading.chars, 0);
  /** The section title, on the first of its passages only. */
  const sectionAt = (list: Reading[], i: number) => (list[i].section !== list[i - 1]?.section ? list[i].section : undefined);
</script>

<section class="card">
  {#if heading}<p class="heading">{heading}</p>{/if}
  <div class="bar">
    <button type="button" aria-label="Previous day" disabled={index === 0} on:click={() => onMove(index - 1)}><CaretLeft size={18} weight="bold" /></button>
    <div>
      <h2>{longDate(day.date)}</h2>
      <span class="soft">
        {#if day.number === null}Day off{:else}Day {day.number} of {total}, {minutesText(dayChars(day) / pace)}{/if}{#if status && STATUS[status]}
          <b class="status" class:missed={status === 'missed'}>{STATUS[status]}</b>{/if}
      </span>
    </div>
    <button type="button" aria-label="Next day" disabled={index === plan.days.length - 1} on:click={() => onMove(index + 1)}><CaretRight size={18} weight="bold" /></button>
  </div>

  {#if day.movedAway}
    <p class="moved soft">{count(day.movedAway, 'reading')} moved to later days.</p>
  {/if}
  {#if day.number !== null && !hasReading(day) && !day.movedAway}
    <p class="moved soft">Nothing to read this day.</p>
  {/if}

  {#if hasReading(day)}
    {#each day.tracks as track, t}
      {#if track.length || !plan.tracks[t].quiet}<div class="track">
        <div class="body">
          {#if plan.tracks.length > 1}<div class="soft small">{plan.tracks[t].label}</div>{/if}
          {#if !track.length}
            <div class="soft none">Nothing today</div>
          {:else if today}
            <ul class="plain">
              {#each track as reading, i}
                {@const section = sectionAt(track, i)}
                {#if section}<li class="soft small section">{section}</li>{/if}
                <li class="tick">
                  <input
                    type="checkbox"
                    checked={!!reading.done}
                    aria-label="{passageText(reading)} is read"
                    on:change={() => onToggle([reading], !reading.done)}
                  />
                  <button type="button" class="ref open" class:read={reading.done} style={bookInk(reading.book)} on:click={() => onOpen(reading)}>{passageText(reading)}</button>
                  {#if reading.moved}<span class="soft small">Catch-up</span>{/if}
                </li>
              {/each}
            </ul>
          {:else if track[0].section}
            {#each track as reading, i}
              {@const section = sectionAt(track, i)}
              {#if section}<div class="soft small section">{section}</div>{/if}
              <div class="ref" style={bookInk(reading.book)}>{passageText(reading)}</div>
            {/each}
          {:else}
            {#each joinReadings(track) as passage}
              <div class="ref" style={bookInk(passage.book)}>{passageText(passage)}</div>
            {/each}
          {/if}
        </div>
        {#if track.length}<div class="soft mins">{minutesText(charsOf(track) / pace)}</div>{/if}
      </div>{/if}
    {/each}

    {#if today}
      <div class="row actions day-actions">
        <button type="button" class="main" on:click={() => onOpen(left[0] ?? readings[0])}>
          <BookOpenText size={18} weight="bold" /> {left.length === 0 ? 'Read again' : left.length < readings.length ? 'Keep reading' : 'Start reading'}
        </button>
        {#key day}<PlayTodayButton plain {planId} {day} onStarted={onPlay} />{/key}
        {#if left.length}
          <button type="button" class="mark-day" on:click={() => onToggle(left, true)}><Check size={18} weight="bold" /> Mark day complete</button>
        {/if}
      </div>
    {/if}
  {/if}
</section>

<style>
  .heading { font-size: 17px; font-weight: 600; margin-bottom: 12px; }
  .bar { display: flex; align-items: center; gap: 10px; }
  .bar > div { flex: 1; min-width: 0; text-align: center; }
  .bar button { width: 46px; padding: 0; display: grid; place-items: center; }
  .bar h2 { font-size: 17px; margin: 0; }
  .status { font-weight: 600; color: var(--ink); margin-left: 5px; }
  .status.missed { text-decoration: underline; }
  .moved { margin-top: 12px; text-align: center; }
  .track { display: flex; gap: 12px; justify-content: space-between; border-top: 1px solid var(--line); margin-top: 12px; padding-top: 12px; }
  .body { min-width: 0; }
  .ref { font-size: 19px; line-height: 1.35; }
  .none { font-size: 16px; }
  .section { margin-top: 6px; }
  .mins { white-space: nowrap; }
  .tick { display: flex; align-items: center; gap: 10px; }
  .open { border: 0; padding: 4px 0; min-height: 38px; text-align: left; }
  .open.read { opacity: 0.6; }
  .actions { margin-top: 14px; }
  .actions :global(button) { display: inline-flex; align-items: center; gap: 7px; }
</style>

<script lang="ts">
  /** A plan a month at a time, as a calendar or as a list with a tick box for each reading. */
  import { CaretLeft, CaretRight, Check } from 'phosphor-svelte';
  import { bookInk, getBookColor, shortBookName } from '../../lib/bibleData';
  import { addDays, passageRange, weekdayOf, type PlanDay, type Reading } from '../../lib/planMaker/engine';
  import { dayChars, dayReadings, dayStatus, hasReading } from '../../lib/planMaker/stats';
  import { count, dayDate, longDate, minutesText, monthName, passageText } from '../../lib/planMaker/words';

  export let days: PlanDay[];
  export let view: 'calendar' | 'list';
  export let today: string;
  /** Characters a minute. */
  export let pace: number;
  /** The day shown above, as an index. The month follows it. */
  export let picked: number;
  export let onPick: (index: number) => void;
  export let onToggle: (readings: Reading[], done: boolean) => void;
  export let onOpen: (reading: Reading) => void;

  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let month = '';
  $: follow(days[picked]?.date);
  function follow(date: string | undefined) {
    if (date) month = date.slice(0, 7);
  }
  $: first = days[0].date.slice(0, 7);
  $: last = days[days.length - 1].date.slice(0, 7);
  function step(by: number) {
    const [y, m] = month.split('-').map(Number);
    month = new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
  }

  $: shown = days.map((day, index) => ({ day, index })).filter(({ day }) => day.date.startsWith(month));
  $: byDate = new Map(shown.map((entry) => [entry.day.date, entry]));
  $: cells = (() => {
    const start = `${month}-01`;
    const out: Array<string | null> = new Array(weekdayOf(start)).fill(null);
    for (let date = start; date.startsWith(month); date = addDays(date, 1)) out.push(date);
    return out;
  })();
  const WORD: Record<string, string> = { done: 'done', ahead: 'done early', missed: 'missed', today: 'today', coming: 'to come' };
</script>

<div class="head">
  <button type="button" aria-label="Previous month" disabled={month <= first} on:click={() => step(-1)}><CaretLeft size={18} weight="bold" /></button>
  <b>{monthName(`${month}-01`)}</b>
  <button type="button" aria-label="Next month" disabled={month >= last} on:click={() => step(1)}><CaretRight size={18} weight="bold" /></button>
</div>

{#if view === 'calendar'}
  <div class="cal">
    {#each WEEKDAYS as name}<span class="soft small name">{name}</span>{/each}
    {#each cells as date}
      {@const entry = date ? byDate.get(date) : undefined}
      {#if !date}
        <span></span>
      {:else if !entry || !hasReading(entry.day)}
        <span class="cell off soft" class:today={date === today}>{Number(date.slice(8))}</span>
      {:else}
        {@const status = dayStatus(entry.day, today)}
        <button
          type="button"
          class="cell"
          class:today={date === today}
          class:picked={entry.index === picked}
          class:missed={status === 'missed'}
          aria-label="{longDate(date)}, {WORD[status]}, {minutesText(dayChars(entry.day) / pace)}"
          on:click={() => onPick(entry.index)}
        >
          <span class="top">{Number(date.slice(8))}{#if status === 'done' || status === 'ahead'}<Check size={13} weight="bold" />{/if}</span>
          <span class="stripe">
            {#each dayReadings(entry.day) as reading}
              <i style="flex:{reading.chars} 0 0;background:{getBookColor(reading.book)};opacity:{reading.done ? 1 : 0.4}"></i>
            {/each}
          </span>
        </button>
      {/if}
    {/each}
  </div>
  <p class="soft small key">Color shows what's read; faded is still to read. A tick is a finished day, a dashed edge a missed one.</p>
{:else}
  <ul class="plain list">
    {#each shown as { day, index } (day.date)}
      {#if hasReading(day) || day.movedAway}
        {@const readings = dayReadings(day)}
        {@const done = readings.filter((reading) => reading.done).length}
        <li class:today={day.date === today}>
          <button type="button" class="text date" on:click={() => onPick(index)}>{dayDate(day.date)}</button>
          <span class="items">
            {#each readings as reading}
              <span class="item">
                <input type="checkbox" checked={!!reading.done} aria-label="{passageText(reading)} is read" on:change={() => onToggle([reading], !reading.done)} />
                <button type="button" class="ref open" class:read={reading.done} style={bookInk(reading.book)} title={reading.section ?? passageText(reading)} on:click={() => onOpen(reading)}>{shortBookName(reading.book)} {passageRange(reading)}</button>
              </span>
            {/each}
            {#if day.movedAway}<span class="soft small tally">{count(day.movedAway, 'reading')} moved to later days</span>{/if}
          </span>
          {#if readings.length}
            <span class="soft small tally">{done}/{readings.length}</span>
            <button type="button" class="all" aria-label="Mark {dayDate(day.date)} complete" disabled={done === readings.length} on:click={() => onToggle(readings.filter((r) => !r.done), true)}><Check size={16} weight="bold" /></button>
          {/if}
        </li>
      {/if}
    {:else}
      <li class="soft">Nothing this month.</li>
    {/each}
  </ul>
{/if}

<style>
  .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
  .head button { width: 46px; padding: 0; display: grid; place-items: center; }
  .cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
  .name { text-align: center; }
  .cell { display: flex; flex-direction: column; justify-content: space-between; min-height: 52px; padding: 5px; border: 1px solid var(--line); border-radius: 7px; font-size: 14px; text-align: left; }
  .cell.off { border-color: transparent; }
  .cell.missed { border-style: dashed; border-color: var(--soft); }
  .cell.today { border: 2px solid var(--ink); padding: 4px; }
  .cell.picked { background: var(--plate); }
  .top { display: flex; justify-content: space-between; align-items: center; }
  .stripe { display: flex; height: 12px; border-radius: 3px; overflow: hidden; }
  .key { margin-top: 10px; }
  .list li { display: flex; align-items: flex-start; gap: 10px; padding: 6px 0; border-top: 1px solid var(--line); }
  .list li.today { border-top: 2px solid var(--ink); }
  .date { flex: 0 0 92px; text-align: left; font-size: 14px; min-height: 36px; }
  .items { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 0 16px; align-items: center; }
  .item { display: inline-flex; align-items: center; gap: 7px; }
  .open { border: 0; padding: 0; min-height: 36px; font-size: 15px; }
  .open.read { opacity: 0.6; }
  .tally { line-height: 36px; }
  .all { min-height: 36px; width: 38px; padding: 0; display: grid; place-items: center; }
</style>

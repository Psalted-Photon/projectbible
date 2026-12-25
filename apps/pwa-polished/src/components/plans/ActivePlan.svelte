<script lang="ts">
  /** A plan being read: today's reading, how far along it is, and every day of it. */
  import { ArrowsClockwise, DownloadSimple, PencilSimple, Trash } from 'phosphor-svelte';
  import type { PlanDay, Reading } from '../../lib/planMaker/engine';
  import { dayToRead, nextDay, planNumbers, planProgress } from '../../lib/planMaker/stats';
  import { planBooks, type SavedPlan } from '../../lib/planMaker/saved';
  import { count, minutesText, number, shortDate } from '../../lib/planMaker/words';
  import BookGrid from './BookGrid.svelte';
  import CatchUpPanel from './CatchUpPanel.svelte';
  import DayCard from './DayCard.svelte';
  import Milestones from './Milestones.svelte';
  import PlanMonth from './PlanMonth.svelte';
  import PlanStrip from './PlanStrip.svelte';
  import StripFooter from './StripFooter.svelte';

  type Layout = 'line' | 'quarter' | 'month';
  export let saved: SavedPlan;
  export let today: string;
  /** Changes when the view should go back to the day to read. */
  export let jump = 0;
  export let theme: string;
  /** Characters a minute. */
  export let perMinute: number;
  export let layout: Layout;
  export let onLayout: (layout: Layout) => void;
  export let onToggle: (readings: Reading[], done: boolean) => void;
  export let onDays: (days: PlanDay[]) => void;
  export let onUndo: (() => void) | null = null;
  export let onOpen: (reading: Reading) => void;
  export let onPlay: () => void;
  export let onRename: (name: string) => void;
  export let onDelete: () => void;
  export let onExport: (kind: 'json' | 'markdown') => void;
  export let onSync: () => void;
  /** "Synced just now", or what the sync is doing. */
  export let syncText = '';
  export let syncing = false;

  let view: 'calendar' | 'list' | 'catchup' = 'calendar';
  let picked = 0;
  let renaming = false;
  let confirming = false;
  let dayCard: HTMLElement;

  $: plan = saved.plan;
  $: days = plan.days;
  $: numbers = planNumbers(plan, perMinute);
  $: progress = planProgress(days, today, perMinute);
  $: due = dayToRead(days, today);
  $: target = due ?? nextDay(days, today);
  $: targetIndex = target ? days.indexOf(target) : 0;

  // Opens on the day to read, and goes back to it for another plan or a new day.
  let openedFor = '';
  $: if (openedFor !== `${saved.id}|${today}|${jump}`) {
    openedFor = `${saved.id}|${today}|${jump}`;
    picked = targetIndex;
    renaming = confirming = false;
  }
  $: if (picked >= days.length) picked = targetIndex;

  $: atTarget = picked === targetIndex;
  $: heading = !target || !atTarget
    ? ''
    : !due
      ? days[0].date > today ? 'Your plan starts soon. First up:' : 'Nothing due today. Next up:'
      : target.date < today
        ? "Here's your next reading"
        : target.tracks.flat().every((reading) => reading.done)
          ? 'Done for today'
          : "Here's your reading for today";

  $: schedule = progress.schedule === 0
    ? 'On schedule'
    : `${count(Math.abs(progress.schedule), 'day')} ${progress.schedule > 0 ? 'ahead' : 'behind'}`;
  $: lastDate = days.filter((day) => day.tracks.some((track) => track.length)).pop()?.date ?? today;

  function pickAndShow(index: number) {
    picked = index;
    dayCard.scrollIntoView({ block: 'nearest' });
  }
  function rename(event: SubmitEvent) {
    const name = String(new FormData(event.currentTarget as HTMLFormElement).get('name') ?? '').trim();
    if (name) onRename(name);
    renaming = false;
  }
  const RING = 2 * Math.PI * 34;
</script>

<div class="grid two">
  <section class="card wide">
    <div class="top">
      <svg viewBox="0 0 80 80" width="80" height="80" role="img" aria-label="{Math.floor(progress.percent)}% read">
        <circle cx="40" cy="40" r="34" fill="none" stroke="var(--plate)" stroke-width="9" />
        <circle cx="40" cy="40" r="34" fill="none" stroke="var(--ink)" stroke-width="9" stroke-dasharray="{(progress.percent / 100) * RING} {RING}" transform="rotate(-90 40 40)" />
        <text x="40" y="46" text-anchor="middle" fill="var(--ink)" font-size="17" font-weight="650">{Math.floor(progress.percent)}%</text>
      </svg>
      <div>
        <p class="big">{saved.name}</p>
        <p class="soft">{number(progress.daysDone)} of {count(progress.daysTotal, 'day')} done. {schedule}.</p>
        <p class="soft">{shortDate(days[0].date)} to {shortDate(lastDate)}</p>
      </div>
    </div>
    {#if progress.versesToday}
      <p class="today">You read {count(progress.versesToday, 'verse')} today, about {minutesText(progress.minutesToday)}.</p>
    {/if}
    <PlanStrip {plan} pace={perMinute} {picked} {layout} {theme} {today} onPick={(i) => (picked = i)} />
    <StripFooter {plan} {layout} {onLayout} />
  </section>

  <div class="stack">
    <div bind:this={dayCard}>
      <DayCard {plan} index={picked} pace={perMinute} {today} {heading} onMove={(i) => (picked = i)} {onToggle} {onOpen} planId={saved.id} {onPlay} />
      {#if target && !atTarget}
        <button type="button" class="back" on:click={() => (picked = targetIndex)}>Back to the day to read</button>
      {/if}
    </div>

    <section class="card">
      <div class="segs views" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'calendar'} on:click={() => (view = 'calendar')}>Calendar</button>
        <button type="button" aria-pressed={view === 'list'} on:click={() => (view = 'list')}>List</button>
        <button type="button" aria-pressed={view === 'catchup'} on:click={() => (view = 'catchup')}>Catch up{progress.missed.length ? ` (${progress.missed.length})` : ''}</button>
      </div>
      {#if view === 'catchup'}
        <CatchUpPanel {days} tracks={plan.tracks.length} weekdays={saved.weekdays} {today} pace={perMinute} onUse={onDays} {onUndo} />
      {:else}
        <PlanMonth {days} {view} {today} pace={perMinute} {picked} onPick={pickAndShow} {onToggle} {onOpen} />
      {/if}
    </section>

    <section class="card">
      <h2>What you've read</h2>
      <BookGrid chosen={new Set(planBooks(plan))} pace={perMinute} share={progress.bookShare} />
    </section>
  </div>

  <div class="stack">
    <section class="card">
      <h2>Your numbers</h2>
      <dl class="tiles">
        <div><dt>Streak</dt><dd>{count(progress.streak, 'day')}</dd></div>
        <div><dt>Longest streak</dt><dd>{count(progress.longestStreak, 'day')}</dd></div>
        <div><dt>Verses today</dt><dd>{number(progress.versesToday)}</dd></div>
        <div><dt>Verses read</dt><dd>{number(progress.versesRead)}</dd></div>
        <div><dt>Verses left</dt><dd>{number(progress.versesLeft)}</dd></div>
        <div><dt>Words read</dt><dd>{number(progress.wordsRead)}</dd></div>
        {#if numbers.chapters}<div><dt>Chapters read</dt><dd>{number(progress.chaptersRead)} of {number(numbers.chapters)}</dd></div>{/if}
        <div><dt>Books finished</dt><dd>{progress.booksFinished.length} of {numbers.books.length}</dd></div>
        <div><dt>Time read</dt><dd>{minutesText(progress.minutesRead)}</dd></div>
        <div><dt>Time left</dt><dd>{minutesText(progress.minutesLeft)}</dd></div>
        <div><dt>Your pace</dt><dd>{progress.pace ? `${minutesText(progress.pace)} a day` : 'Not started'}</dd></div>
        <div><dt>Average day</dt><dd>{minutesText(numbers.average)}</dd></div>
        {#if progress.bestDay}<div><dt>Biggest day</dt><dd>{count(progress.bestDay.verses, 'verse')}</dd></div>{/if}
      </dl>
      {#if progress.finish}
        <p class="finish">
          At your pace you'll finish {shortDate(progress.finish)}{#if progress.finish > lastDate && today < lastDate}. The plan ends {shortDate(lastDate)}{:else if progress.finish < lastDate}, ahead of {shortDate(lastDate)}{/if}.
        </p>
      {/if}
      <div class="finish"><slot name="pace" /></div>
    </section>

    {#if numbers.milestones.length}
      <section class="card">
        <h2>Days to look forward to</h2>
        <Milestones milestones={numbers.milestones} share={progress.bookShare} percent={progress.percent} />
      </section>
    {/if}

    <section class="card tools">
      <h2>This plan</h2>
      {#if renaming}
        <form on:submit|preventDefault={rename}>
          <!-- svelte-ignore a11y_autofocus -->
          <input type="text" name="name" maxlength="80" aria-label="Plan name" value={saved.name} autofocus on:keydown={(e) => { if (e.key === 'Escape') { e.preventDefault(); renaming = false; } }} />
          <div class="row"><button type="submit" class="main">Save</button><button type="button" on:click={() => (renaming = false)}>Cancel</button></div>
        </form>
      {:else}
        <button type="button" on:click={() => (renaming = true)}><PencilSimple size={17} weight="bold" /> Rename</button>
      {/if}
      <button type="button" on:click={() => onExport('markdown')}><DownloadSimple size={17} weight="bold" /> Export as Markdown</button>
      <button type="button" on:click={() => onExport('json')}><DownloadSimple size={17} weight="bold" /> Export as JSON</button>
      <button type="button" on:click={onSync} disabled={syncing}><ArrowsClockwise size={17} weight="bold" /> {syncing ? 'Syncing…' : 'Sync now'}</button>
      {#if syncText && !syncing}<p class="soft small">{syncText}</p>{/if}
      {#if confirming}
        <p>Delete this plan and everything ticked in it?</p>
        <div class="row"><button type="button" class="danger" on:click={onDelete}>Yes, delete</button><button type="button" on:click={() => (confirming = false)}>Keep it</button></div>
      {:else}
        <button type="button" on:click={() => (confirming = true)}><Trash size={17} weight="bold" /> Delete plan</button>
      {/if}
    </section>
  </div>
</div>

<style>
  .top { display: flex; gap: 16px; align-items: center; margin-bottom: 14px; }
  .top svg { flex: none; }
  .top > div { min-width: 0; overflow-wrap: anywhere; }
  .today { margin-bottom: 10px; font-weight: 600; }
  .back { width: 100%; margin-top: 8px; }
  .views { margin-bottom: 14px; }
  .finish { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
  .tools { display: grid; gap: 8px; }
  .tools h2 { margin: 0 0 2px; }
  .tools > button { display: flex; align-items: center; gap: 9px; text-align: left; }
  form { display: grid; gap: 8px; }
</style>

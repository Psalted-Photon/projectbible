<script lang="ts">
  /** Making a new plan: every choice, with the finished plan drawn as you go. */
  import { ArrowLeft, Minus, Plus, Shuffle } from 'phosphor-svelte';
  import { addDays, daysBetween, weekdayOf } from '../../lib/planMaker/engine';
  import {
    ALL_BOOKS, NT_BOOKS, OT_BOOKS, PRESETS, bookSize, fromPreset, lastDay, mainChars, makePlan, newRecipe,
    type Arrange, type Daily, type Length, type Order, type Plan, type Preset, type Recipe,
  } from '../../lib/planMaker/recipe';
  import { planNumbers } from '../../lib/planMaker/stats';
  import { count, minutesADay, minutesText, shortDate } from '../../lib/planMaker/words';
  import BookGrid from './BookGrid.svelte';
  import DayCard from './DayCard.svelte';
  import PlanBand from './PlanBand.svelte';
  import PlanNumbersCard from './PlanNumbersCard.svelte';
  import PlanStrip from './PlanStrip.svelte';
  import StripFooter from './StripFooter.svelte';

  export let today: string;
  export let theme: string;
  export let layout: 'line' | 'quarter' | 'month';
  export let onLayout: (layout: 'line' | 'quarter' | 'month') => void;
  /** Characters a minute. */
  export let perMinute: number;
  /** The choices so far, kept by the parent so leaving and coming back loses nothing. */
  export let recipe: Recipe;
  export let onBack: (() => void) | null = null;
  export let onCreate: (recipe: Recipe, plan: Plan) => void;

  /** Longest plan it makes: ten years. */
  const MAX_DAYS = 3653;
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const LENGTHS: Array<[Exclude<Length, 'custom'>, string]> = [
    ['30d', '30 days'], ['60d', '60 days'], ['90d', '90 days'], ['6m', '6 months'], ['1y', '1 year'], ['2y', '2 years'],
  ];
  const ARRANGE: Array<[Arrange, string, string]> = [
    ['side', 'Side by side', 'Some Old Testament and some New Testament every day, finishing together.'],
    ['straight', 'Straight through', 'One book after another.'],
    ['groups', 'A bit of everything', 'A little from each part of the Bible every day, all finishing together.'],
  ];
  const ORDERS: Array<[Order, string]> = [['bible', 'Bible order'], ['chrono', 'Chronological'], ['shuffled', 'Shuffled']];
  const DAILY: Array<[Daily, string]> = [['off', 'No'], ['order', 'In order'], ['shuffled', 'Shuffled']];

  const newSeed = () => Math.floor(Math.random() * 1e9);
  let presetId = '';
  let picked = 0;

  /** Change some choices. Dates are kept sensible here, in one place. */
  function set(change: Partial<Recipe>, keepPreset = false) {
    const next = { ...recipe, ...change };
    if (next.length !== 'custom') next.end = lastDay(next.start, next.length);
    if (next.end < next.start) next.end = next.start;
    if (daysBetween(next.start, next.end) > MAX_DAYS) next.end = addDays(next.start, MAX_DAYS - 1);
    if (!keepPreset) presetId = '';
    recipe = next;
  }

  function pickPreset(preset: Preset) {
    recipe = { ...fromPreset(preset, recipe.start, newSeed()), weekdays: recipe.weekdays };
    presetId = preset.id;
  }

  // The slider's handle moves at once; the plan follows a moment behind, so
  // dragging stays smooth on a phone.
  let keep = recipe.keep;
  let keepTimer = 0;
  $: keep = recipe.keep;
  function slide(event: Event) {
    keep = Number((event.currentTarget as HTMLInputElement).value);
    clearTimeout(keepTimer);
    keepTimer = window.setTimeout(() => set({ keep }), 40);
  }

  $: length = daysBetween(recipe.start, recipe.end);
  $: plan = makePlan(recipe, length);
  $: numbers = planNumbers(plan, perMinute);
  $: if (picked >= plan.days.length) picked = 0;
  $: ready = numbers.minutes > 0;

  // The far end of the slider, so the range can be drawn against how wide it gets.
  $: widest = ready ? planNumbers(makePlan({ ...recipe, keep: 100 }, length), perMinute).heavyMinutes : 1;
  $: scaleTop = Math.max(widest, numbers.heavyMinutes, 0.1) * 1.05;
  const at = (minutes: number, top: number) => `${(minutes / top) * 100}%`;
  $: without = numbers.tracks.filter((track) => track.emptyDays > 0 && !plan.tracks.find(({ id }) => id === track.id)?.quiet);
  $: harmony = recipe.source === 'harmony';
  $: mcheyne = recipe.source === 'mcheyne';
  $: leapDayOff = mcheyne && plan.days.some(({ date, number }) => number === null && date.endsWith('-02-29') && recipe.weekdays[weekdayOf(date)]);

  /** Pick the last day so an average day takes this long. */
  function byMinutes(minutes: number) {
    let extras = 0;
    if (recipe.psalm !== 'off') extras += bookSize('Psalm').chars / 150;
    if (recipe.proverb !== 'off') extras += bookSize('Proverbs').chars / 31;
    const perDay = Math.max(minutes * perMinute - extras, minutes * perMinute * 0.2);
    let left = Math.max(1, Math.round(mainChars(recipe) / perDay));
    let end = recipe.start;
    for (let i = 0; i < MAX_DAYS; i++) {
      end = addDays(recipe.start, i);
      if (recipe.weekdays[weekdayOf(end)] && --left <= 0) break;
    }
    set({ length: 'custom', end });
  }

  function toggleWeekday(i: number) {
    const weekdays = recipe.weekdays.map((on, day) => (day === i ? !on : on));
    // A plan needs at least one reading day a week.
    if (weekdays.some(Boolean)) set({ weekdays }, true);
  }
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  function setDate(which: 'start' | 'end', input: HTMLInputElement) {
    if (!validDate(input.value)) input.value = recipe[which];
    else if (which === 'start') set({ start: input.value }, true);
    else set({ length: 'custom', end: input.value });
    input.value = recipe[which];
  }

  const presetBooks = (preset: Preset) =>
    preset.set.source === 'harmony' ? ['Matthew', 'Mark', 'Luke', 'John'] : (preset.set.books ?? ALL_BOOKS);
</script>

{#if onBack}
  <button type="button" class="text back" on:click={onBack}><ArrowLeft size={15} weight="bold" /> Back to your plans</button>
{/if}

<div class="grid two">
  <section class="wide">
    <h2>Start from a ready-made plan, or change anything below</h2>
    <div class="presets">
      {#each PRESETS as preset}
        <button type="button" aria-pressed={presetId === preset.id} on:click={() => pickPreset(preset)}>
          <PlanBand books={presetBooks(preset)} />
          <b>{preset.name}</b>
          <span class="small">{preset.about}</span>
        </button>
      {/each}
    </div>
  </section>

  <section class="card wide">
    {#if ready}
      <p class="big" aria-live="polite">{minutesADay(numbers.lightMinutes, numbers.heavyMinutes, numbers.average)}</p>
      <p class="soft under">
        {count(numbers.readingDays, 'reading day')}, from {shortDate(recipe.start)} to {shortDate(recipe.end)}.
        {minutesText(numbers.average)} on average.
      </p>
      {#if leapDayOff}
        <p class="under">February 29 is a day off, since M'Cheyne's year has 365 days.</p>
      {:else if numbers.emptyDays}
        <p class="under">{count(numbers.emptyDays, 'day')} {numbers.emptyDays === 1 ? 'has' : 'have'} nothing to read. A shorter plan, or more books, would fill {numbers.emptyDays === 1 ? 'it' : 'them'}.</p>
      {/if}
      <PlanStrip {plan} pace={perMinute} {picked} {layout} {theme} onPick={(i) => (picked = i)} />
      <StripFooter {plan} {layout} {onLayout} />
    {:else}
      <p class="big">Nothing to read yet</p>
      <p class="soft">{numbers.readingDays ? 'Pick at least one book below.' : 'There are no reading days in these dates. Pick a later last day, or turn on more weekdays.'}</p>
    {/if}
  </section>

  <div class="stack main-side">
    <DayCard {plan} index={picked} pace={perMinute} onMove={(i) => (picked = i)} />

    <section class="card">
      <h2>What to read</h2>
      <div class="segs pick">
        <button type="button" aria-pressed={recipe.source === 'books'} on:click={() => set({ source: 'books', keep: harmony ? 0 : recipe.keep, balance: 'time' })}>Pick books</button>
        <button type="button" aria-pressed={harmony} on:click={() => set({ source: 'harmony', keep: harmony ? recipe.keep : 100 })}>Gospel Harmony</button>
        <button type="button" aria-pressed={mcheyne} on:click={() => set({ source: 'mcheyne', keep: harmony ? 0 : recipe.keep, balance: 'time' })}>M'Cheyne</button>
      </div>
      {#if mcheyne}
        <p class="soft">Robert Murray M'Cheyne made this calendar for his church in Scotland in 1842. It has four readings a day and takes you through the Old Testament once, and the New Testament and Psalms twice. He meant two of them for reading with your family and two for reading on your own.</p>
        {#if numbers.readingDays !== 365}
          <p class="soft other">His calendar is 365 days long. Yours has {count(numbers.readingDays, 'reading day')}, so the same readings are shared out in the same order.</p>
        {/if}
      {:else if harmony}
        <p class="soft">Robertson's harmony: Matthew, Mark, Luke and John woven into one story, in 185 sections. Each day gives you the matching passages from each Gospel.</p>
      {:else}
        <div class="segs quick">
          <button type="button" aria-pressed={recipe.books.length === 66} on:click={() => set({ books: ALL_BOOKS })}>Whole Bible</button>
          <button type="button" on:click={() => set({ books: OT_BOOKS })}>Old</button>
          <button type="button" on:click={() => set({ books: NT_BOOKS })}>New</button>
          <button type="button" on:click={() => set({ books: [] })}>None</button>
        </div>
        <div class="plan-books"><BookGrid chosen={new Set(recipe.books)} pace={perMinute} onChange={(books) => set({ books })} /></div>
      {/if}
    </section>

    {#if ready}<PlanNumbersCard {plan} {numbers} onPick={(i) => (picked = i)} />{/if}
  </div>

  <section class="card choices">
    <h2>Your plan</h2>
    <div class="field">
      <label class="label" for="plan-name">Name</label>
      <input id="plan-name" type="text" maxlength="80" placeholder="Morning reading" value={recipe.name} on:input={(e) => set({ name: e.currentTarget.value }, true)} />
    </div>

    <div class="field">
      <span class="label">How long</span>
      <div class="segs wrap" role="group" aria-label="How long">
        {#each LENGTHS as [id, label]}
          <button type="button" aria-pressed={recipe.length === id} on:click={() => set({ length: id })}>{label}</button>
        {/each}
      </div>
      <div class="dates">
        <label class="soft small">First day<input type="date" value={recipe.start} on:change={(e) => setDate('start', e.currentTarget)} /></label>
        <label class="soft small">Last day<input type="date" value={recipe.end} on:change={(e) => setDate('end', e.currentTarget)} /></label>
      </div>
    </div>

    <div class="field">
      <span class="label">Or pick your minutes a day</span>
      <div class="segs" role="group" aria-label="Minutes a day">
        {#each [5, 10, 15, 20, 30, 60] as minutes}
          <button type="button" aria-pressed={ready && recipe.length === 'custom' && Math.round(numbers.average) === minutes} on:click={() => byMinutes(minutes)}>{minutes}</button>
        {/each}
      </div>
      <p class="note">This sets the last day for you.</p>
    </div>

    <div class="field">
      <span class="label">Reading days</span>
      <div class="segs" role="group" aria-label="Reading days">
        {#each WEEKDAYS as name, i}
          <button type="button" aria-label={name} aria-pressed={recipe.weekdays[i]} on:click={() => toggleWeekday(i)}>{name[0]}</button>
        {/each}
      </div>
    </div>

    {#if !mcheyne}<div class="field">
      <span class="label">Make days even by</span>
      <div class="segs" role="group" aria-label="Make days even by">
        <button type="button" aria-pressed={recipe.balance === 'time'} on:click={() => set({ balance: 'time' })}>Reading time</button>
        <button type="button" aria-pressed={recipe.balance === 'count'} on:click={() => set({ balance: 'count' })}>{harmony ? 'Sections' : 'Chapters'}</button>
      </div>
      {#if recipe.balance === 'count'}
        <p class="note">The same number of whole {harmony ? 'sections' : 'chapters'} every day, give or take one. Long ones make long days.</p>
      {/if}
    </div>{/if}

    <div class="field">
      {#if mcheyne}
        <span class="label">How much the days vary</span>
      {:else if recipe.balance === 'time'}
        <label class="label" for="plan-keep">When a {harmony ? 'section' : 'chapter'} is long</label>
        <input id="plan-keep" type="range" min="0" max="100" step="5" value={keep} on:input={slide} />
        <div class="ends soft small"><span>Split it evenly</span><span>Keep it whole</span></div>
      {/if}
      {#if ready}
        <div class="range" role="img" aria-label="Days run from {minutesText(numbers.lightMinutes)} to {minutesText(numbers.heavyMinutes)}">
          <i style="left:{at(numbers.lightMinutes, scaleTop)};width:{at(numbers.heavyMinutes - numbers.lightMinutes, scaleTop)}"></i>
          <b style="left:{at(numbers.average, scaleTop)}"></b>
        </div>
        <div class="ends"><span>Lightest {minutesText(numbers.lightMinutes)}</span><span>Heaviest {minutesText(numbers.heavyMinutes)}</span></div>
        <p class="note">
          {#if mcheyne}M'Cheyne's own divisions, with long chapters split where he split them.{:else if harmony}Whole sections stay together at the right end.{:else if numbers.splitChapters}{count(numbers.splitChapters, 'chapter')} split across days.{:else}No chapter is split.{/if}
          {#each without as track}
            {' '}{count(track.emptyDays, 'day')} without {track.label}.
          {/each}
          {#if !mcheyne && !without.length && plan.tracks.length > 1}Every day has some of each.{/if}
        </p>
      {/if}
    </div>

    {#if recipe.source === 'books'}
      <div class="field">
        <span class="label">How to read it</span>
        <div class="segs" role="group" aria-label="How to read it">
          {#each ARRANGE as [id, label]}
            <button type="button" aria-pressed={recipe.arrange === id} on:click={() => set({ arrange: id })}>{label}</button>
          {/each}
        </div>
        <p class="note">{ARRANGE.find(([id]) => id === recipe.arrange)?.[2]}</p>
      </div>

      <div class="field">
        <span class="label">Order</span>
        <div class="segs" role="group" aria-label="Order">
          {#each ORDERS as [id, label]}
            <button type="button" aria-pressed={recipe.order === id} on:click={() => set({ order: id, seed: newSeed() })}>{label}</button>
          {/each}
        </div>
        {#if recipe.order === 'shuffled'}
          <button type="button" class="again" on:click={() => set({ seed: newSeed() })}><Shuffle size={16} weight="bold" /> Shuffle again</button>
        {:else}
          <label class="check"><input type="checkbox" checked={recipe.reverse} on:change={(e) => set({ reverse: e.currentTarget.checked })} />Backwards, last chapter first</label>
        {/if}
      </div>

      <div class="field">
        <span class="label">Times through</span>
        <div class="row">
          <button type="button" aria-label="Fewer times" disabled={recipe.times <= 1} on:click={() => set({ times: recipe.times - 1 })}><Minus size={16} weight="bold" /></button>
          <b class="times">{recipe.times}</b>
          <button type="button" aria-label="More times" disabled={recipe.times >= 10} on:click={() => set({ times: recipe.times + 1 })}><Plus size={16} weight="bold" /></button>
        </div>
      </div>
    {/if}

    <div class="field">
      <span class="label">Add a psalm every day</span>
      <div class="segs" role="group" aria-label="Add a psalm every day">
        {#each DAILY as [id, label]}<button type="button" aria-pressed={recipe.psalm === id} on:click={() => set({ psalm: id })}>{label}</button>{/each}
      </div>
    </div>
    <div class="field">
      <span class="label">Add a chapter of Proverbs every day</span>
      <div class="segs" role="group" aria-label="Add a chapter of Proverbs every day">
        {#each DAILY as [id, label]}<button type="button" aria-pressed={recipe.proverb === id} on:click={() => set({ proverb: id })}>{label}</button>{/each}
      </div>
    </div>

    <slot name="pace" />

    <button type="button" class="text" on:click={() => { recipe = newRecipe(today); presetId = ''; picked = 0; }}>Start over</button>
  </section>
</div>

<div class="create">
  <button type="button" class="main create-plan" disabled={!ready} on:click={() => onCreate(recipe, plan)}>Create plan</button>
</div>

<style>
  /* On a phone the choices come straight after the day, ahead of the books and
     the numbers, so the slider is near the plan it changes. */
  @media (max-width: 899px) {
    .main-side.main-side { display: contents; }
    .choices { order: 1; }
    .main-side > :global(.card:not(:first-child)) { order: 2; }
  }
  .back { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 10px; }
  .presets { display: flex; gap: 8px; overflow-x: auto; padding: 3px 3px 8px; margin: 0 -3px; scroll-snap-type: x proximity; }
  .presets button { flex: 0 0 180px; scroll-snap-align: start; display: flex; flex-direction: column; gap: 3px; text-align: left; background: var(--card); padding: 10px; }
  .presets button[aria-pressed='true'] { background: var(--on); }
  .presets b { margin-top: 5px; line-height: 1.25; }
  .presets .small { opacity: 0.8; line-height: 1.3; }
  .other { margin-top: 8px; }
  .under { margin: 4px 0 12px; }
  .pick { margin-bottom: 12px; }
  .quick { margin-bottom: 14px; }
  .dates { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
  .dates label { min-width: 0; }
  .dates input { margin-top: 4px; }
  .ends { display: flex; justify-content: space-between; gap: 10px; }
  .range { position: relative; height: 14px; border-radius: 7px; background: var(--plate); margin: 14px 0 6px; }
  .range i { position: absolute; top: 0; bottom: 0; min-width: 6px; border-radius: 7px; background: var(--soft); transition: left 0.15s, width 0.15s; }
  .range b { position: absolute; top: -3px; bottom: -3px; width: 3px; margin-left: -1.5px; border-radius: 2px; background: var(--ink); }
  .again { display: inline-flex; align-items: center; gap: 7px; margin-top: 8px; }
  .times { min-width: 34px; text-align: center; font-size: 18px; }
  .create { position: sticky; bottom: 0; padding: 12px 0 calc(env(safe-area-inset-bottom, 0px) + 12px); background: var(--bg); }
  .create button { width: 100%; min-height: 48px; font-size: 16px; }
  @media (prefers-reduced-motion: reduce) { .range i { transition: none; } }
</style>

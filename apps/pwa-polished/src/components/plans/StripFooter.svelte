<script lang="ts">
  /** Under the strip: what the lanes and colors are, and how it's laid out. */
  import { BIBLE_BOOKS, CATEGORY_COLORS, CATEGORY_LABELS } from '../../lib/bibleData';
  import type { Plan } from '../../lib/planMaker/recipe';

  type Layout = 'line' | 'quarter' | 'month';
  export let plan: Plan;
  export let layout: Layout;
  export let onLayout: (layout: Layout) => void;

  const LAYOUTS: Array<[Layout, string]> = [
    ['line', 'One line'],
    ['quarter', '3 months a row'],
    ['month', 'A month a row'],
  ];
  $: read = new Set(plan.days.flatMap((day) => day.tracks.flat().map((reading) => reading.book)));
  $: categories = [...new Set(BIBLE_BOOKS.filter((book) => read.has(book.name)).map((book) => book.category))];
</script>

{#if plan.tracks.length > 1}
  <p class="soft small lanes">Top to bottom: {plan.tracks.map((track) => track.label).join('; ')}</p>
{/if}
<div class="legend soft small">
  {#each categories as category}
    <span><i style="background:{CATEGORY_COLORS[category]}"></i>{CATEGORY_LABELS[category]}</span>
  {/each}
</div>
<div class="segs" role="group" aria-label="Strip layout">
  {#each LAYOUTS as [id, label]}
    <button type="button" aria-pressed={layout === id} on:click={() => onLayout(id)}>{label}</button>
  {/each}
</div>

<style>
  .lanes { margin-top: 10px; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 8px; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
  .segs { margin-top: 12px; max-width: 420px; }
</style>

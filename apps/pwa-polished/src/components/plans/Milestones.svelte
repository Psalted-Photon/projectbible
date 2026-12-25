<script lang="ts">
  /** The days to look forward to: finishing each part of the Bible, and halfway. */
  import { Check } from 'phosphor-svelte';
  import type { PlanNumbers } from '../../lib/planMaker/stats';
  import { shortDate } from '../../lib/planMaker/words';
  import PlanBand from './PlanBand.svelte';

  export let milestones: PlanNumbers['milestones'];
  /** Book → share read. Given, finished ones are ticked. */
  export let share: Map<string, number> | null = null;
  export let percent = 0;

  const reached = (books: string[], from: Map<string, number> | null, read: number) =>
    !!from && (books.length ? books.every((book) => (from.get(book) ?? 0) === 1) : read >= 50);
</script>

<ul class="plain">
  {#each milestones as item}
    <li>
      <div class="line">
        <span>{item.label}{#if reached(item.books, share, percent)} <Check size={15} weight="bold" aria-label="Done" />{/if}</span>
        <span class="soft date">{shortDate(item.date)}</span>
      </div>
      {#if item.books.length}<PlanBand books={item.books} {share} height={6} />{/if}
    </li>
  {/each}
</ul>

<style>
  li + li { margin-top: 12px; }
  .date { white-space: nowrap; }
  .line { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 4px; }
</style>

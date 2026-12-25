<script lang="ts">
  /** A thin band in the plan's book colors, each as wide as the time it takes. */
  import { getBookColor } from '../../lib/bibleData';
  import { bookSize } from '../../lib/planMaker/recipe';

  /** Books in reading order. */
  export let books: string[];
  /** Book → share read, 0 to 1. Unread parts are faded. Left out, all of it is solid. */
  export let share: Map<string, number> | null = null;
  export let height = 8;

  $: parts = books.map((book) => ({ book, chars: bookSize(book).chars, read: share ? (share.get(book) ?? 0) : 1 }));
</script>

<span class="band" style="height:{height}px" aria-hidden="true">
  {#each parts as part}
    <span style="flex:{part.chars * part.read} 0 0;background:{getBookColor(part.book)}"></span>
    {#if part.read < 1}
      <span class="left" style="flex:{part.chars * (1 - part.read)} 0 0;background:{getBookColor(part.book)}"></span>
    {/if}
  {/each}
</span>

<style>
  .band { display: flex; width: 100%; border-radius: 4px; overflow: hidden; background: var(--plate); }
  .left { opacity: 0.25; }
</style>

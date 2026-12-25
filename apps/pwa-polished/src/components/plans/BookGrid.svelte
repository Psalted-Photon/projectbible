<script lang="ts">
  /**
   * The 66 books as tiles in their own colors. Two uses: picking books for a
   * new plan, and showing how much of each has been read (`share`).
   */
  import { CATEGORY_COLORS, BIBLE_BOOKS, shortBookName, outlineColorFor } from '../../lib/bibleData';
  import { luminance } from '../../lib/themeColors';
  import { GROUPS, bookSize, booksInGroup, groupTitle } from '../../lib/planMaker/recipe';
  import { minutesText } from '../../lib/planMaker/words';

  /** The books that are in the plan. */
  export let chosen: Set<string>;
  /** Characters a minute. */
  export let pace: number;
  /** Book → share read, 0 to 1. Given, the tiles show progress instead of picking. */
  export let share: Map<string, number> | null = null;
  export let onChange: (books: string[]) => void = () => {};

  const colorOf = new Map(BIBLE_BOOKS.map((book) => [book.name, CATEGORY_COLORS[book.category]]));
  /** Black or white, whichever is easier to read on the color. */
  const textOn = (color: string) => (luminance(color) > 0.18 ? '#111' : '#fff');

  function toggle(book: string) {
    const next = new Set(chosen);
    if (!next.delete(book)) next.add(book);
    onChange([...next]);
  }
  function toggleGroup(id: string) {
    const books = booksInGroup(id);
    const all = books.every((book) => chosen.has(book));
    const next = new Set(chosen);
    for (const book of books) all ? next.delete(book) : next.add(book);
    onChange([...next]);
  }
  const percent = (book: string, from: Map<string, number>) => Math.floor((from.get(book) ?? 0) * 100);
</script>

<div class="groups">
  {#each GROUPS as group}
    {@const books = booksInGroup(group.id)}
    {@const inPlan = books.filter((book) => chosen.has(book))}
    {#if !share || inPlan.length}
      <div class="group">
        <div class="head">
          <span>{groupTitle(group.label)}</span>
          {#if !share}
            <button type="button" class="text small" on:click={() => toggleGroup(group.id)}>
              {inPlan.length === books.length ? 'Clear' : 'Pick all'}
            </button>
          {/if}
        </div>
        <div class="tiles-books">
          {#each share ? inPlan : books as book}
            {@const color = colorOf.get(book) ?? '#888'}
            {#if share}
              {@const done = percent(book, share)}
              <div class="tile" style="--c:{color};--edge:{outlineColorFor(color) || color}" title="{book}: {done}% read">
                <span class="fill" style="width:{done}%"></span>
                <span class="name">{shortBookName(book)}</span>
                <span class="sub">{done === 100 ? 'Done' : `${done}%`}</span>
              </div>
            {:else}
              <button
                type="button"
                class="tile"
                class:on={chosen.has(book)}
                aria-pressed={chosen.has(book)}
                aria-label={book}
                style="--c:{color};--edge:{outlineColorFor(color) || color};--t:{textOn(color)}"
                on:click={() => toggle(book)}
              >
                <span class="name">{shortBookName(book)}</span>
                <span class="sub">{minutesText(bookSize(book).chars / pace)}</span>
              </button>
            {/if}
          {/each}
        </div>
      </div>
    {/if}
  {/each}
</div>

<style>
  .groups { display: grid; gap: 14px; }
  .head { display: flex; justify-content: space-between; align-items: center; min-height: 32px; font-size: 14px; }
  .tiles-books { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 5px; }
  .tile {
    position: relative; overflow: hidden; display: block; text-align: left; line-height: 1.25;
    border: 1px solid var(--line); border-left: 4px solid var(--edge); border-radius: 7px; padding: 5px 6px; min-height: 44px;
    color: var(--ink); background: transparent; font-size: 14px;
  }
  .tile.on { background: var(--c); color: var(--t); border-color: var(--edge); }
  .name, .sub { position: relative; display: block; white-space: nowrap; }
  .sub { font-size: 12px; opacity: 0.85; font-weight: 400; }
  .fill { position: absolute; left: 0; bottom: 0; height: 5px; background: var(--edge); }
</style>

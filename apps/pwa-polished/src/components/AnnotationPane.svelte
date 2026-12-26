<script lang="ts">
  /**
   * One verse's commentary and cross-references: the inside of the window a
   * commentary pill or a ◆ opens. See lib/annotationWindow.ts for how it opens
   * and why there is only one.
   */
  import { onDestroy, tick } from "svelte";
  import { get } from "svelte/store";
  import { IndexedDBCommentaryStore, type CommentaryEntry } from "../adapters/CommentaryStore";
  import { IndexedDBTskReferenceStore, type TskEntry } from "../adapters/TskReferenceStore";
  import { renderVersePreviewHtml } from "../lib/verseRendering";
  import { verseAtEnglishRef } from '../lib/companion';
  import { landingIn } from '../lib/versification';
  import CompanionLine from './CompanionLine.svelte';
  import { getAuthorColor, getAuthorInitials, TSK_COLOR } from "../lib/annotationConfig";
  import { parseRefString } from "../lib/parseRefString";
  import { getBookColor, ringVar } from "../lib/bibleData";
  import { linkifyCommentaryRefs } from "../lib/linkifyCommentaryRefs";
  import { sanitizePackHtml } from "../lib/sanitizePackHtml";
  import { navigationStore } from "../stores/navigationStore";
  import { windowStore } from "../lib/stores/windowStore";
  import { annotationReader, type AnnotationTab, type AnnotationView } from "../lib/annotationWindow";
  import AuthorPill from "./AuthorPill.svelte";
  import { mountStep, whileMounted } from "../lib/back/backList";
  import ReadAloudTextButton from "./ReadAloudTextButton.svelte";
  import { commentaryParagraphs, type SpokenParagraph } from "../lib/tts/speechText";
  import { sayReferences } from "../lib/tts/spokenRefs";
  import { showOriginalWordAt } from "./OriginalWordPopup.svelte";

  export let windowId: string;
  export let view: Partial<AnnotationView> | undefined;

  const commentaryStore = new IndexedDBCommentaryStore();
  const tskStore = new IndexedDBTskReferenceStore();

  // What is on the page. It changes all at once, when the next verse's entries
  // are in, so switching verses never shows an empty window.
  let displayBook = '';
  let displayChapter = 0;
  let displayVerse = 0;
  let displayTskEntries: TskEntry[] = [];
  let displayCommentaryEntries: CommentaryEntry[] = [];
  let activeTab: AnnotationTab = 'references';
  let ready = false;

  let bodyEl: HTMLDivElement | null = null;

  /**
   * A tapped reference's verse, shown over the bottom of the window. Tapping it
   * goes there in the reader itself, with the usual start-here mark and a crumb
   * back, rather than into a cut-down copy of the chapter inside the window.
   */
  let pillPreview: { book: string; chapter: number; verse: number; text: string } | null = null;
  /** The translation the previewed verse was read in. */
  let previewTranslation = '';

  // ——— Showing a verse ———
  // Every open bumps `seq`. The scroll and tab saved below land in the same
  // state without bumping it, so they never come back around as an open.
  let shownSeq = 0;
  let showTicket = 0;
  $: if (view?.seq && view.seq !== shownSeq) {
    shownSeq = view.seq;
    void show(view as AnnotationView);
  }

  async function show(v: AnnotationView): Promise<void> {
    const ticket = ++showTicket;
    clearTimeout(scrollTimer);
    pillPreview = null;
    const [entries, tsk] = await Promise.all([
      commentaryStore.getChapterCommentary(v.book, v.chapter),
      tskStore.getVerseReferences(v.book, v.chapter, v.verse),
    ]);
    if (ticket !== showTicket) return;
    displayBook = v.book;
    displayChapter = v.chapter;
    displayVerse = v.verse;
    displayTskEntries = tsk;
    displayCommentaryEntries = entries.filter((e) => e.verseStart === v.verse && v.authors.includes(e.author));
    activeTab = v.shownTab;
    ready = true;
    await tick();
    if (ticket !== showTicket || !bodyEl) return;
    if (v.scrollTop !== null) bodyEl.scrollTop = v.scrollTop;
    else scrollToTarget(v.author);
  }

  /** Scrolls the body to the top, then (if an author is given) into that author's section. */
  function scrollToTarget(author: string) {
    if (!bodyEl) return;
    bodyEl.scrollTop = 0;
    if (!author) return;
    const el = bodyEl.querySelector<HTMLElement>(`#${authorToId(author)}`);
    if (el) bodyEl.scrollTop = el.getBoundingClientRect().top - bodyEl.getBoundingClientRect().top;
  }

  // The spot read to and the tab showing are kept in the window's state: moving
  // it to another edge builds this again, and so does a relaunch.
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  function handleScroll() {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (bodyEl) windowStore.updateContentState(windowId, { scrollTop: bodyEl.scrollTop });
    }, 200);
  }
  onDestroy(() => clearTimeout(scrollTimer));

  function pickTab(tab: AnnotationTab) {
    activeTab = tab;
    windowStore.updateContentState(windowId, { shownTab: tab });
  }

  // ——— Following a reference ———
  /** The reader this verse's mark is in, which is where its links go. */
  function reader() {
    return annotationReader(view?.readerId ?? '');
  }

  function readerTranslation(): string {
    return reader()?.translation() ?? get(navigationStore).translation;
  }

  async function handleRefClick(ref: string) {
    const target = parseRefString(ref, displayBook, displayChapter);
    if (!target) return;
    const ticket = showTicket;
    const translation = readerTranslation();
    const text = await verseAtEnglishRef(translation, target.book, target.chapter, target.verse);
    // Another mark was tapped meanwhile: this is no longer its preview.
    if (ticket !== showTicket) return;
    previewTranslation = translation;
    pillPreview = {
      book: target.book,
      chapter: target.chapter,
      verse: target.verse,
      text,
    };
  }

  /** Go to the previewed verse in the reader, which leaves a crumb back to this spot. */
  function handlePillClick() {
    if (!pillPreview || !view) return;
    // The reference is in English numbering; the reader lands where its text keeps it.
    const { book, chapter, verse } = landingIn(readerTranslation(), pillPreview);
    pillPreview = null;
    reader()?.follow(
      { book, chapter, verse },
      {
        surface: 'annotation',
        book: displayBook,
        chapter: displayChapter,
        verse: displayVerse,
        tab: view.tab ?? activeTab,
        shownTab: activeTab,
        author: view.author ?? '',
        scrollTop: bodyEl?.scrollTop ?? 0,
      },
    );
  }

  function dismissPill() {
    pillPreview = null;
  }

  // The phone's Back closes the verse preview first, then the window.
  whileMounted(() => windowStore.closeWindow(windowId));
  const backPill = mountStep(dismissPill);
  $: backPill.set(!!pillPreview);

  // Event delegation for commentary-ref spans injected by linkifyCommentaryRefs.
  function handleCommentaryBodyClick(e: MouseEvent | KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (!target.classList.contains('commentary-ref')) {
      // A Greek or Hebrew word in the comment: its meaning beside it.
      if (e instanceof MouseEvent && !target.closest('a, button')) showOriginalWordAt(e);
      return;
    }
    if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
    const ref = target.dataset.ref;
    if (ref) handleRefClick(ref);
  }

  // Group TSK entries by keyword
  $: tskByKeyword = groupTskByKeyword(displayTskEntries);

  function groupTskByKeyword(entries: TskEntry[]): Array<{ keyword: string | null; refs: string[] }> {
    const map = new Map<string, string[]>();
    const order: Array<string | null> = [];
    for (const entry of entries) {
      const key = entry.keyword ?? "";
      if (!map.has(key)) {
        map.set(key, []);
        order.push(entry.keyword);
      }
      map.get(key)!.push(...entry.references);
    }
    return order.map((k) => ({ keyword: k, refs: map.get(k ?? "") ?? [] }));
  }

  /** Converts an author name to a DOM-safe id, e.g. "King Comments" → "cg-king-comments" */
  function authorToId(author: string): string {
    return 'cg-' + author.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  // Group commentary entries by author
  $: commentaryByAuthor = groupCommentaryByAuthor(displayCommentaryEntries);

  function groupCommentaryByAuthor(
    entries: CommentaryEntry[]
  ): Array<{ author: string; entries: CommentaryEntry[] }> {
    const map = new Map<string, CommentaryEntry[]>();
    for (const entry of entries) {
      if (!map.has(entry.author)) map.set(entry.author, []);
      map.get(entry.author)!.push(entry);
    }
    return Array.from(map.entries()).map(([author, entries]) => ({ author, entries }));
  }

  function trimKeyword(kw: string | null): string {
    if (!kw) return '';
    const cut = kw.indexOf('"');
    const phrase = cut > 0 ? kw.slice(0, cut).trimEnd() : kw;
    return phrase.length > 80 ? phrase.slice(0, 80) + '…' : phrase;
  }

  // ——— Read Aloud ———
  // Every commentator shown for this verse, in the order shown, then it stops.
  // Closing the window leaves it playing; the floating player has the controls.
  $: readTitle = `Commentary · ${displayBook} ${displayChapter}:${displayVerse}`;

  function readParagraphs(): SpokenParagraph[] {
    const entries = commentaryByAuthor.flatMap((g) => g.entries);
    return [{ title: sayReferences(`${displayBook} ${displayChapter}:${displayVerse}.`) }, ...commentaryParagraphs(entries, { verses: false })];
  }

  function verseLabel(): string {
    if (!displayBook) return '';
    return displayVerse
      ? `${displayBook} ${displayChapter}:${displayVerse}`
      : `${displayBook} ${displayChapter}`;
  }
</script>

<div class="annotation-pane">
  <!-- Header -->
  <div class="panel-header">
    <div class="panel-tabs">
      <button
        class="tab-btn"
        class:active={activeTab === "references"}
        on:click={() => pickTab("references")}
      >
        ◆ Refs
        {#if displayTskEntries.length > 0}
          <span class="badge" style="background:{TSK_COLOR}">{displayTskEntries.length}</span>
        {/if}
      </button>
      <button
        class="tab-btn"
        class:active={activeTab === "commentary"}
        on:click={() => pickTab("commentary")}
      >
        ● Comm
        {#if displayCommentaryEntries.length > 0}
          <span class="badge" style="background:#666">{displayCommentaryEntries.length}</span>
        {/if}
      </button>
    </div>
    <div class="panel-title">{verseLabel()}</div>
    {#if activeTab === "commentary" && displayCommentaryEntries.length > 0}
      <span class="panel-read">
        <ReadAloudTextButton title={readTitle} paragraphs={readParagraphs} size={17} label="Read this commentary aloud" />
      </span>
    {/if}
  </div>

  <!-- Content -->
  <div class="panel-body" bind:this={bodyEl} on:scroll={handleScroll}>
    {#if ready}
      {#if activeTab === "references"}
        {#if displayTskEntries.length === 0}
          <p class="empty-msg">No TSK cross-references for this verse.<br/><span class="hint">Import the <em>tsk-references.sqlite</em> pack to enable them.</span></p>
        {:else}
          {#each tskByKeyword as group}
            <div class="ref-group">
              {#if group.keyword}
                <div class="ref-keyword">
                  <span class="diamond" style="color:{TSK_COLOR}">◆</span>
                  <strong title={group.keyword}>{trimKeyword(group.keyword)}</strong>
                </div>
              {/if}
              <ul class="ref-list">
                {#each group.refs as ref}
                  {@const refTarget = parseRefString(ref, displayBook, displayChapter)}
                  <li class="ref-item">
                    <button
                      class="ref-link-btn"
                      class:navigable={!!refTarget}
                      style="--ref-color:{refTarget ? getBookColor(refTarget.book) : '#8ab4f8'};{ringVar(refTarget ? getBookColor(refTarget.book) : null)}"
                      on:click={() => handleRefClick(ref)}
                    >{ref}</button>
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        {/if}
      {/if}

      {#if activeTab === "commentary"}
        {#if displayCommentaryEntries.length === 0}
          <p class="empty-msg">No commentary for this verse.<br/><span class="hint">Import the <em>commentaries.sqlite</em> pack to enable them.</span></p>
        {:else}
          {#each commentaryByAuthor as group}
            <div class="commentary-group" id={authorToId(group.author)}>
              <div
                class="commentary-author-header"
                style="border-left: 4px solid {getAuthorColor(group.author)}"
              >
                <AuthorPill
                  variant="round"
                  color={getAuthorColor(group.author)}
                  initials={getAuthorInitials(group.author)}
                  title={group.author}
                />
                <span class="author-name">{group.author}</span>
              </div>
              {#each group.entries as entry}
                {#if entry.title && entry.title !== group.author}
                  <div class="entry-title">{entry.title}</div>
                {/if}
                <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                <div
                  class="entry-text"
                  on:click={handleCommentaryBodyClick}
                  on:keydown={handleCommentaryBodyClick}
                >{@html sanitizePackHtml(linkifyCommentaryRefs(entry.text, entry.book, entry.chapter, entry.author))}</div>
              {/each}
            </div>
          {/each}
        {/if}
      {/if}
    {/if}
  </div>

  <!-- Single-verse pill popup -->
  {#if pillPreview !== null}
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <div class="pill-overlay" on:click={dismissPill}>
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <div class="pill-card" on:click|stopPropagation>
        <div class="pill-ref-label">{pillPreview.book} {pillPreview.chapter}:{pillPreview.verse}</div>
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <div class="pill-verse-text" on:click={handlePillClick}>
          {#if pillPreview.text}
            {@html renderVersePreviewHtml(pillPreview.text)}
          {:else}
            <span class="hint">Verse text not available.</span>
          {/if}
          <CompanionLine shown={previewTranslation} book={pillPreview.book} chapter={pillPreview.chapter} verse={pillPreview.verse} englishRef />
        </div>
        <div class="pill-hint">Tap to go there</div>
      </div>
    </div>
  {/if}
</div>

<style>
  .annotation-pane {
    position: relative;
    height: 100%;
    background: #1e1e1e;
    color: #e0e0e0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  /* ——— Header ——— */
  .panel-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 16px 0;
    border-bottom: 1px solid #333;
    flex-shrink: 0;
  }

  .panel-tabs {
    display: flex;
    gap: 4px;
    flex: 1;
  }

  .tab-btn {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    color: #888;
    font-size: 13px;
    font-weight: 600;
    padding: 6px 12px 8px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: color 0.15s, border-color 0.15s;
    white-space: nowrap;
  }

  .tab-btn.active {
    color: #e0e0e0;
    border-bottom-color: #667eea;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    border-radius: 9px;
    font-size: 11px;
    font-weight: 700;
    color: #fff;
    padding: 0 4px;
  }

  .panel-title {
    font-size: 12px;
    color: #777;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .panel-read :global(.rat-btn) {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    color: #888;
  }
  .panel-read :global(.rat-btn:hover) {
    background: rgba(255, 255, 255, 0.06);
    color: #ccc;
  }
  .panel-read :global(.rat-btn.live) {
    color: #9d7af5;
  }

  /* ——— Body ——— */
  .panel-body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 16px 24px;
    overscroll-behavior: contain;
    font-family: 'Merriweather', Georgia, serif;
  }

  /* Docked left or right, the window's resize grip lies over a strip of its
     inner edge. Keep the tabs and the references clear of it. */
  :global(.panel-right) .panel-header,
  :global(.panel-right) .panel-body {
    padding-left: 26px;
  }
  :global(.panel-left) .panel-header,
  :global(.panel-left) .panel-body {
    padding-right: 26px;
  }

  /* ——— References ——— */
  .ref-group {
    margin-bottom: 14px;
    padding-bottom: 12px;
    border-bottom: 1px solid #2a2a2a;
  }

  .ref-group:last-child {
    border-bottom: none;
  }

  .ref-keyword {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    margin-bottom: 6px;
    color: #ccc;
  }

  .diamond {
    font-size: 10px;
  }

  .ref-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
  }

  .ref-item {
    font-size: 12px;
    color: #8ab4f8;
    cursor: default;
  }

  /* ——— Commentary ——— */
  .commentary-group {
    margin-bottom: 20px;
    padding-bottom: 16px;
    border-bottom: 1px solid #2a2a2a;
  }

  .commentary-group:last-child {
    border-bottom: none;
  }

  .commentary-author-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    padding-left: 8px;
  }

  .author-name {
    font-size: 13px;
    font-weight: 600;
    color: #ccc;
  }

  .entry-title {
    font-size: 12px;
    font-weight: 600;
    color: #888;
    margin-bottom: 4px;
    padding-left: 8px;
  }

  .entry-text {
    font-size: 13px;
    line-height: 1.6;
    color: #d0d0d0;
    padding-left: 8px;
    margin-bottom: 8px;
  }

  /* ——— Empty states ——— */
  .empty-msg {
    color: #666;
    font-size: 13px;
    margin-top: 20px;
    text-align: center;
    line-height: 1.8;
  }

  .hint {
    font-size: 11px;
    color: #555;
  }

  /* ——— Clickable ref link buttons ——— */
  .ref-link-btn {
    background: none;
    border: none;
    color: var(--ref-color, #8ab4f8);
    text-shadow: var(--book-ring, none);
    font: inherit;
    font-size: 12px;
    padding: 0;
    cursor: default;
    text-align: left;
  }

  .ref-link-btn.navigable {
    cursor: pointer;
    text-decoration: underline;
    text-decoration-style: dotted;
    text-underline-offset: 2px;
  }

  .ref-link-btn.navigable:hover {
    color: color-mix(in srgb, var(--ref-color, #8ab4f8) 70%, white);
    text-decoration-style: solid;
  }

  /* ——— Single-verse pill popup ——— */
  .pill-overlay {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(1px);
    z-index: 10;
    display: flex;
    align-items: flex-end;
    padding: 12px 16px;
  }

  .pill-card {
    background: #2a2a2a;
    border-radius: 10px;
    padding: 12px 14px;
    width: 100%;
    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.55);
  }

  .pill-ref-label {
    font-size: 11px;
    color: #888;
    font-weight: 600;
    letter-spacing: 0.3px;
    margin-bottom: 6px;
  }

  .pill-verse-text {
    font-size: 15px;
    color: #e8e8e8;
    line-height: 1.65;
    cursor: pointer;
    user-select: none;
  }

  .pill-verse-text:hover {
    color: #fff;
  }

  .pill-hint {
    font-size: 10px;
    color: #555;
    margin-top: 8px;
  }

  /* ——— Inline commentary ref links ——— */
  :global(.commentary-ref) {
    color: var(--ref-color, #8ab4f8);
    text-shadow: var(--book-ring, none);
    text-decoration: underline;
    text-decoration-style: dotted;
    text-underline-offset: 2px;
    cursor: pointer;
    border-radius: 2px;
    padding: 0 1px;
  }

  :global(.commentary-ref:hover) {
    color: color-mix(in srgb, var(--ref-color, #8ab4f8) 70%, white);
    text-decoration-style: solid;
    background: color-mix(in srgb, var(--ref-color, #8ab4f8) 12%, transparent);
  }
</style>

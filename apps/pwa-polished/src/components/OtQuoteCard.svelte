<script lang="ts">
  /**
   * The card that opens when you tap the ❝OT❞ mark in a verse's gutter.
   *
   * It shows two things and nothing else: which Old Testament passage the verse
   * is quoting, and how that passage reads in the Septuagint. No "Quoted"
   * label, no book-color bar, no rendering of the verse in the translation you
   * are already reading — you know your translation and you can see the words.
   *
   * The Septuagint wording is the entire point. Hebrews 1:7 says God makes his
   * angels spirits and his ministers a flame of fire; an English Psalm 104:4
   * translated from the Hebrew says winds and messengers, and the quotation
   * dissolves. The Greek Old Testament reads exactly what Hebrews reads. So the
   * one piece of chrome that stays is the quiet "Septuagint" line — without it
   * these words look like an error against the psalm you would find by
   * navigating there. That is provenance, not decoration.
   *
   * Positioning is the part that differs from FootnoteCard. That card anchors
   * to its marker's point and falls back to just below it, which for a gutter
   * mark sitting on a verse's first line drops the card straight onto the verse
   * you tapped. Here the anchor is the verse's whole box and the card always
   * sits below it — see placement below.
   */
  import { createEventDispatcher } from 'svelte';
  import { ArrowRight } from 'phosphor-svelte';
  import { fadeAway, grow } from '../lib/motion';
  import { formatOtRef, formatOtVerses, isGospelBook, type OtQuoteEntry, type OtQuoteRef } from '../lib/otQuotesIndex';
  import { mtToLxxPsalm } from '../lib/lxxPsalms';
  import { getBookColor, bookInk, inkStyle } from '../lib/bibleData';
  import { OT_CARD_GAP, OT_CARD_MAX_HEIGHT } from '../lib/otCardMetrics';

  /**
   * The tapped verse's box in viewport coordinates — what to stay clear of.
   *
   * Only the bottom edge matters now that the card is always below the verse,
   * so the top is not passed. The left edge and width are for centering.
   */
  export let verseBottom = 0;
  export let verseLeft = 0;
  export let verseWidth = 0;

  export let entry: OtQuoteEntry;
  /** Which of the entry's references is expanded. */
  export let refIndex = 0;
  export let text = '';
  export let busy = false;
  export let unavailable = false;
  /**
   * The short name of the translation you read in — "NET", "BSB" — for the
   * button that goes to the passage there instead of in the Septuagint. The
   * name itself is the label: shorter than any phrase for "your translation"
   * and it says exactly where the button goes. Null hides it (the reader works
   * out when: a Greek New Testament has no Old Testament page to land on).
   */
  export let yoursLabel: string | null = null;

  const dispatch = createEventDispatcher();

  // Narrower than FootnoteCard's 320: one reference and one sentence, against a
  // note that can run to a paragraph and list a dozen passages.
  const WIDTH = 280;
  const GAP = OT_CARD_GAP;
  const EDGE = 8;

  let rootEl: HTMLElement;

  /**
   * Move the card to the end of <body>.
   *
   * Mandatory, not tidiness: the light and sepia themes put `filter: invert(1)`
   * on panels, and a CSS filter makes its element the containing block for any
   * fixed-position descendant. Rendered in place the card would be positioned
   * against the panel and clipped away. Same reason FootnoteCard does it.
   */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  $: activeRef = entry.refs[refIndex];
  $: hasLxx = !!entry.lxx[refIndex];
  // A Gospel passage (1 Tim 5:18 → Luke 10:7) shows in your own translation, so
  // it has no Septuagint button and no Septuagint to be missing.
  $: gospel = isGospelBook(activeRef?.book);

  /**
   * A reference as the Septuagint numbers it, where there is a Septuagint.
   *
   * The words on the card are the Septuagint's and "Septuagint →" opens the
   * Septuagint, so the heading has to be its number too. Headed with the
   * English one, Mark 14:21's card read "Psalm 41:9" over the words of LXX
   * 40:9, and the button went to 40:9. Only the Psalms number differently
   * (from Psalm 10 to 147 the LXX runs one behind), so everywhere else this
   * returns the reference unchanged.
   */
  function shownRef(e: OtQuoteEntry, i: number): OtQuoteRef {
    const ref = e.refs[i];
    const lxx = e.lxx[i];
    if (!lxx || (lxx.book === ref.book && lxx.chapter === ref.chapter && lxx.verse === ref.verse)) {
      return ref;
    }
    // A range keeps its end only when both ends land in the same LXX psalm.
    const end = ref.endVerse && ref.book === 'Psalms' ? mtToLxxPsalm(ref.chapter, ref.endVerse) : null;
    return {
      book: lxx.book,
      chapter: lxx.chapter,
      verse: lxx.verse,
      ...(end && end.chapter === lxx.chapter ? { endVerse: end.verse } : {}),
    };
  }

  $: shown = shownRef(entry, refIndex);
  // Said underneath whenever it differs, so the number in an English Bible is
  // never lost — that is the one most readers will go looking for.
  $: renumbered = shown !== activeRef;

  // The reference names a book, so it is drawn in that book's color — Isaiah
  // purple, Deuteronomy its own — exactly as the book reads everywhere else in
  // the app. Only text takes it, here and on the chips below. The card's edge,
  // the grade caption and the chip outlines stay gold or silver, because those
  // carry the other fact: whether this is a quotation or an echo. Two facts,
  // two channels; letting the book color touch the outlines would erase the
  // grade, and letting the grade hold the chip text would erase the book.
  $: refColor = getBookColor(activeRef.book);

  // Which grade of claim this is. The gutter mark carries it in its color, but
  // that color is gone the moment the card covers the mark, so the card says
  // it in words. "Echoing" rather than "alludes to": it is the word used for
  // exactly this relationship, and it is short enough never to wrap beside →.
  $: isAllusion = entry.grade === 'allusion';
  $: gradeLabel = isAllusion ? 'Echoing' : 'Quoting';

  // ── Placement ──────────────────────────────────────────────────────────
  //
  // Always below the verse. Never above, even when above has more room: above
  // the verse is where the verse you were just reading is, and covering it is
  // the one thing this card must not do. Choosing the roomier side would put
  // the card there roughly half the time, which is why that choice is gone.
  //
  // Room below is not this file's problem to solve either. The reader nudges
  // itself down on open (nudgeOtCardIntoView in BibleReader) so that a whole
  // card fits, the way the radial ring does, and the scroll handler re-measures
  // as it goes. What is left here is the last-resort guard: if the verse's
  // bottom has genuinely gone off the screen mid-scroll, the card hides rather
  // than squeezing to nothing.
  //
  // The height is not known until it renders, so the measured box is used where
  // there is one and a sensible guess on the first frame.
  const MAX_HEIGHT = OT_CARD_MAX_HEIGHT;
  let measured = 150;
  $: if (rootEl) measured = Math.min(rootEl.offsetHeight || measured, MAX_HEIGHT);

  $: viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  $: viewportW = typeof window !== 'undefined' ? window.innerWidth : 400;

  // How much room there is under the verse. A verse scrolled part way off the
  // bottom has a box reaching past the viewport, so this clamps at zero rather
  // than going negative and reading as room.
  $: roomBelow = Math.max(0, viewportH - Math.max(verseBottom, 0) - GAP - EDGE);

  /**
   * The shortest card worth drawing: the header, one line of verse, the foot.
   *
   * Below this the card is not a smaller card, it is a sliver, so this is also
   * the threshold at which the card gives up its anchor — see `top`.
   */
  const MIN_HEIGHT = 96;

  /**
   * The height the card is allowed, which is whatever is under the verse, down
   * to a floor.
   *
   * There used to be no floor, on the reasoning that a floor could push the
   * card back over the verse. What it actually did was make the card vanish.
   * Revelation 19:2 sits near the top of a short chapter that is briefly the
   * only one loaded: there is no room below to scroll into, `roomBelow` comes
   * out under 48, and the card rendered itself `visibility: hidden`. The page
   * had already moved, so the tap looked like it did nothing at all. Scrolling
   * down with a card open hit the same branch and made it disappear mid-read,
   * which is the "it vanishes near the bottom" half of the same bug.
   *
   * The floor is safe because the card still never moves upward: `top` is the
   * verse's bottom edge and nothing clamps it back. A floored card low on the
   * screen overflows the bottom rather than covering the verse, which is the
   * trade this feature has always made — the words you tapped stay readable.
   */
  $: cappedHeight = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, roomBelow));

  // Anchored to the verse's bottom edge and grown downward, so the card cannot
  // reach the verse.
  //
  // In paragraph layout a .verse is an inline box, and getBoundingClientRect
  // returns the union of its line boxes — so verseBottom is the bottom of the
  // verse's last line whether it runs to one line or six. No per-line walking
  // is needed; the box already measured is the right one.
  //
  // Nothing clamps it back upward: an upward clamp is what would undo the
  // whole rule. When the verse sits low enough that a floor-height card will
  // not fit above the screen's edge, the card simply runs off the bottom. Its
  // top — the reference and the first line of the quotation — stays on screen,
  // and the rest comes back with a scroll. Running off the bottom is
  // recoverable; disappearing, which is what it used to do, is not.
  $: top = verseBottom + GAP;

  // Centered on the verse rather than on the mark: the mark sits hard against
  // the left gutter, so centering on it would push the card off the left edge on
  // a phone every time.
  $: left = Math.min(
    Math.max(verseLeft + verseWidth / 2 - WIDTH / 2, EDGE),
    Math.max(EDGE, viewportW - WIDTH - EDGE),
  );
</script>

<svelte:window on:keydown={(e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  e.preventDefault();
  dispatch('close');
}} />

<!-- No hidden state. The card stays up until you tap away or press Escape,
     which is what "it should just stay and scroll" means: a card that removes
     itself because of where the page happens to be scrolled is indistinguish-
     able from a card that crashed. -->
<div
  class="ot-card themed"
  class:ot-echo={isAllusion}
  bind:this={rootEl}
  use:portal
  use:grow={new DOMRect(verseLeft, verseBottom - 1, verseWidth, 1)}
  out:fadeAway
  style="left:{left}px; top:{top}px; width:{WIDTH}px; max-height:{cappedHeight}px;"
>
  <div class="ot-head">
    <div class="ot-head-lines">
      <span class="ot-grade">{gradeLabel}</span>
      <span class="ot-ref" style={inkStyle(refColor)}>{formatOtRef(shown)}</span>
      {#if renumbered}
        <span class="ot-english">{formatOtVerses(activeRef)} in English Bibles</span>
      {/if}
    </div>
  </div>

  <!-- A verse can quote several passages at once — Hebrews 1:5 braids three
       together. Showing three verse texts stacked would turn the card into the
       page it is meant to stay off, so the others are labels that swap which
       one is expanded. -->
  {#if entry.refs.length > 1}
    <div class="ot-others">
      {#each entry.refs as ref, i}
        <button
          class="ot-other"
          class:active={i === refIndex}
          style={bookInk(ref.book)}
          on:click|stopPropagation={() => dispatch('select', { index: i })}
        >{formatOtRef(shownRef(entry, i))}</button>
      {/each}
    </div>
  {/if}

  <div class="ot-body">
    {#if busy}
      <p class="ot-note show-late">Loading…</p>
    {:else if unavailable}
      <!-- Never a silent fall back to the translation you are reading: those
           would be the wrong words presented as the right ones, which is the
           one failure this card exists to prevent. LXX Jeremiah is ordered
           differently and lxx2012 does not carry every chapter. -->
      <p class="ot-note">{gospel ? 'Could not load this passage' : 'No Septuagint text for this passage'}</p>
    {:else}
      <p class="ot-verse">{@html text}</p>
    {/if}
  </div>

  <!-- The source line and the way there are the same control now. It was a bare
       → in the top right with the word "Septuagint" sitting unexplained at the
       bottom; two halves of one idea at opposite corners of a small card. Read
       together — "Septuagint →" — the label says both what you are looking at
       and where the button goes, and the top right is left bare. -->
  {#if !busy && (yoursLabel || (!unavailable && !gospel))}
    <div class="ot-foot">
      <!-- Your own translation sits to the left so Septuagint keeps its corner.
           It goes by the English number (Psalm 41:9, the "in English Bibles"
           line), and stays when there is no Septuagint text, where it is the
           only way through. -->
      {#if yoursLabel}
        <button
          class="ot-goto"
          title="Read {formatOtVerses(activeRef)} in {yoursLabel}"
          on:click|stopPropagation={() => dispatch('gotoyours', { index: refIndex })}
        >
          <span>{yoursLabel}</span>
          <ArrowRight size={12} weight="bold" />
        </button>
      {/if}
      {#if !unavailable && !gospel}
        <button
          class="ot-goto"
          title={hasLxx ? 'Read it in the Septuagint' : 'Go to the passage'}
          on:click|stopPropagation={() => dispatch('goto', { index: refIndex })}
        >
          <span>Septuagint</span>
          <ArrowRight size={12} weight="bold" />
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* One accent color per card, and it is the color of the mark you tapped:
     gold for a quotation, silver for an echo. Held in a custom property so the
     edge, the grade line and the reference all turn together — the card should
     read as the same object as the mark, not as a panel with a colored word
     in it. --ot-ink is the same hue lifted for text, which needs more contrast
     against #2a2a2a than a 3px border does. */
  .ot-card {
    --ot-accent: #c9a227;
    --ot-ink: #d9b23c;
    position: fixed;
    z-index: 10000;
    display: flex;
    flex-direction: column;
    padding: 7px 10px 8px;
    background: #2a2a2a;
    border: 1px solid #444;
    border-left: 3px solid var(--ot-accent);
    border-radius: 6px;
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.5);
  }

  .ot-card.ot-echo {
    --ot-accent: #b8c4cc;
    --ot-ink: #cbd6de;
  }

  .ot-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex: 0 0 auto;
  }

  /* Stacked lines: the grade, the reference, and for a renumbered psalm the
     English number under it. */
  .ot-head-lines {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  /* Same quiet register as the SEPTUAGINT foot line, so it reads as a caption
     over the reference rather than as a heading of its own. */
  .ot-grade {
    color: var(--ot-ink);
    font-size: 0.6rem;
    font-weight: 600;
    letter-spacing: 0.09em;
    line-height: 1.2;
    opacity: 0.75;
    text-transform: uppercase;
    white-space: nowrap;
  }

  /* Color comes from the book, inline — see refColor. No color here, or it
     would win on specificity grounds half the time and the book would be gold. */
  .ot-ref {
    font-size: 0.82rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* A footnote to the reference, not a second heading: small, gray, upright so
     it does not read as part of the italic quotation below. */
  .ot-english {
    color: #8a8a8a;
    font-size: 0.66rem;
    line-height: 1.2;
    white-space: nowrap;
  }

  /* Reads as the source line it replaced — same quiet uppercase register — but
     it is a button, so it takes the card's accent rather than the gray the
     label had, and a surface to be pressable. */
  .ot-goto {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: #333;
    border: none;
    border-radius: 3px;
    color: var(--ot-ink);
    cursor: pointer;
    font-size: 0.66rem;
    font-weight: 600;
    letter-spacing: 0.05em;
    line-height: 1;
    padding: 4px 8px;
    text-transform: uppercase;
    flex: 0 0 auto;
  }

  .ot-goto:hover {
    background: #3d3d3d;
    filter: brightness(1.12);
  }

  .ot-others {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
    flex: 0 0 auto;
  }

  /* Same split as the header: the ring carries the grade, the text carries the
     book. Each chip is its own reference, so each takes its own book's color
     inline — Hebrews 1:5 braids Psalms and 2 Samuel, and the chips say so.
     No color here; the inline one would lose to it half the time.

     The unselected chips are dimmed rather than grayed, because gray is now the
     one thing they cannot be: the book color is the only label a chip has. */
  .ot-other {
    background: none;
    border: 1px solid #3f3f3f;
    border-radius: 3px;
    cursor: pointer;
    font-size: 0.68rem;
    opacity: 0.55;
    padding: 2px 6px;
  }

  .ot-other.active {
    border-color: var(--ot-accent);
    opacity: 1;
  }

  .ot-body {
    margin-top: 6px;
    overflow-y: auto;
    min-height: 0;
  }

  .ot-verse {
    margin: 0;
    color: #cfcfcf;
    font-size: 0.84rem;
    font-style: italic;
    line-height: 1.45;
  }

  .ot-note {
    margin: 0;
    color: #8a8a8a;
    font-size: 0.78rem;
    font-style: italic;
  }

  /* Holds the controls to the bottom right, where the source line was. */
  .ot-foot {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 5px;
    flex: 0 0 auto;
  }
</style>

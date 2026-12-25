<script lang="ts">
  /**
   * The reading speed test: read one passage, tap Done, and get your words a
   * minute. No clock shows while reading.
   *
   * A time that can't be right (Done tapped too soon, or the app left halfway)
   * asks for another try and is never offered as a speed.
   */
  import { onDestroy, onMount, tick } from 'svelte';
  import { X } from 'phosphor-svelte';
  import { SPEED_PASSAGE, SPEED_PASSAGE_WORDS } from '../../data/reading-speed-passage';
  import { allowSleep, stayAwake } from '../../lib/installAwake';
  import { ALL_BOOKS, NT_BOOKS, bookSize } from '../../lib/planMaker/recipe';
  import { count, minutesText, number } from '../../lib/planMaker/words';
  import TranslationTag from '../byHeart/TranslationTag.svelte';

  export let onUse: (wordsAMinute: number) => void;
  export let onClose: () => void;

  /** Words a minute. Outside these, it wasn't someone reading it through. */
  const FASTEST = 800;
  const SLOWEST = 40;
  const HOLD = 'reading speed test';

  let dialog: HTMLDialogElement;
  let stage: 'ready' | 'reading' | 'result' | 'again' = 'ready';
  let why = '';
  let startedAt = 0;
  let seconds = 0;
  let speed = 0;

  onMount(() => dialog.showModal());
  onDestroy(() => allowSleep(HOLD));

  async function start() {
    stage = 'reading';
    stayAwake(HOLD);
    await tick();
    dialog.scrollTop = 0;
    startedAt = performance.now();
  }
  function tryAgain(reason: string) {
    why = reason;
    show('again');
  }
  function show(next: 'result' | 'again') {
    stage = next;
    allowSleep(HOLD);
    void tick().then(() => (dialog.scrollTop = 0));
  }
  function done() {
    seconds = (performance.now() - startedAt) / 1000;
    speed = Math.round(SPEED_PASSAGE_WORDS / (seconds / 60));
    if (speed > FASTEST) tryAgain('That was too quick to be the whole passage.');
    else if (speed < SLOWEST) tryAgain('That took long enough that something probably interrupted you.');
    else show('result');
  }
  function leftTheApp() {
    if (document.visibilityState === 'hidden' && stage === 'reading') tryAgain('You left partway through, so the time would be off.');
  }

  const wordsOf = (books: string[]) => books.reduce((sum, book) => sum + bookSize(book).words, 0);
  $: timeText = seconds < 59.5
    ? count(seconds, 'second')
    : `${Math.floor(Math.round(seconds) / 60)} min ${Math.round(seconds) % 60} sec`;
</script>

<svelte:document on:visibilitychange={leftTheApp} />

<dialog bind:this={dialog} aria-label="Time my reading" on:cancel|preventDefault={onClose}>
  <button type="button" class="close" aria-label="Close" on:click={onClose}><X size={18} weight="bold" /></button>

  {#if stage === 'ready'}
    <div class="middle">
      <p class="big">Time my reading</p>
      <p>You'll read the story of Lazarus, {SPEED_PASSAGE.reference}. It takes most people three or four minutes.</p>
      <p>Read it the way you normally would, then tap Done at the end.</p>
      <button type="button" class="main" on:click={start}>Ready, set, read</button>
    </div>
  {:else if stage === 'reading'}
    <article>
      {#each SPEED_PASSAGE.paragraphs as paragraph}
        <p>{#each paragraph as [verse, text]}<sup>{verse}</sup>{text}{' '}{/each}</p>
      {/each}
      <button type="button" class="main" on:click={done}>Done</button>
      <p class="credit">{SPEED_PASSAGE.reference} <TranslationTag translation="NET" /></p>
    </article>
  {:else if stage === 'result'}
    <div class="middle">
      <p>You read</p>
      <p class="speed">{number(speed)}</p>
      <p>words a minute</p>
      <dl class="tiles">
        <div><dt>This passage</dt><dd>{number(SPEED_PASSAGE_WORDS)} words</dd></div>
        <div><dt>Your time</dt><dd>{timeText}</dd></div>
        <div><dt>Whole Bible</dt><dd>{minutesText(wordsOf(ALL_BOOKS) / speed)}</dd></div>
        <div><dt>New Testament</dt><dd>{minutesText(wordsOf(NT_BOOKS) / speed)}</dd></div>
        <div><dt>Bible in a year</dt><dd>{minutesText(wordsOf(ALL_BOOKS) / speed / 365)} a day</dd></div>
        <div><dt>At 15 min a day</dt><dd>{count(Math.ceil(wordsOf(ALL_BOOKS) / speed / 15), 'day')}</dd></div>
      </dl>
      <button type="button" class="main" on:click={() => onUse(speed)}>Use my speed</button>
      <button type="button" on:click={start}>Try again</button>
    </div>
  {:else}
    <div class="middle">
      <p class="big">Let's try that again</p>
      <p>{why}</p>
      <button type="button" class="main" on:click={start}>Ready, set, read</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: 100%; max-width: none; height: 100%; max-height: none; margin: 0; border: 0;
    padding: calc(env(safe-area-inset-top, 0px) + 14px) 20px calc(env(safe-area-inset-bottom, 0px) + 28px);
    overflow-y: auto; overscroll-behavior: contain;
    background: var(--bg); color: var(--ink);
  }
  .close { float: right; display: grid; place-items: center; width: 42px; padding: 0; }
  .middle { max-width: 380px; min-height: 80%; margin: 0 auto; display: grid; gap: 14px; align-content: center; text-align: center; clear: both; }
  .middle .main, article .main { width: 100%; min-height: 50px; }
  .speed { font-size: 72px; font-weight: 700; line-height: 1; }
  .middle .tiles { grid-template-columns: 1fr 1fr; text-align: left; margin: 10px 0; }
  article { max-width: 640px; margin: 0 auto; clear: both; }
  /* The reader's own text size and line spacing, where there is a reader. */
  article p { margin-bottom: 1em; font-size: var(--base-font-size, 18px); line-height: var(--line-spacing, 1.6); }
  sup { margin-right: 3px; font-size: 0.65em; line-height: 0; color: var(--soft); }
  article .main { margin-top: 12px; }
  article .credit { margin-top: 18px; font-size: 13px; color: var(--soft); text-align: center; }
</style>

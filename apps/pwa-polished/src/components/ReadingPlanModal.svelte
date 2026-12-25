<script lang="ts">
  /**
   * The Reading Plan window: the plan being read, making a new one, every plan
   * at once, the finished ones, and the Devotionals tab.
   *
   * The screens are in components/plans. What they show and change goes
   * through lib/planMaker/appPlans.ts; this file only holds what's on screen.
   */
  import { ArrowRight, BookOpenText, Plus, Trophy } from 'phosphor-svelte';
  import { onDestroy, onMount } from 'svelte';
  import { getCustomThemeSettings, getSettings, resolveTheme, updateSettings } from '../adapters/settings';
  import { mountStep } from '../lib/back/backList';
  import { download } from '../lib/backup/saveFile';
  import {
    activePlans, archivePlan, createPlan, daysToRestore, deletePlan, openArchive, openPlan, renamePlan, saveDays,
    tickReadings, tidyPlans, uploadMissingPlans,
  } from '../lib/planMaker/appPlans';
  import type { PlanDay, Reading } from '../lib/planMaker/engine';
  import { openReading } from '../lib/planMaker/readPlan';
  import { newRecipe, type Plan, type Recipe } from '../lib/planMaker/recipe';
  import { defaultName, planBooks, planJson, planMarkdown, type SavedPlan } from '../lib/planMaker/saved';
  import { dayReadings, paceOf, planProgress, type Pace } from '../lib/planMaker/stats';
  import { count, longDate, minutesText, number } from '../lib/planMaker/words';
  import { formatSyncLabel, isSyncRunning, syncService, type SyncState } from '../lib/sync';
  import { luminance, mix } from '../lib/themeColors';
  import { todayStore } from '../stores/clockStore';
  import { devotionalTarget } from '../stores/devotionalStore';
  import { parallelStore } from '../stores/parallelStore';
  import { profileModalStore } from '../stores/profileModalStore';
  import { readingProgressVersion } from '../stores/readingProgressVersionStore';
  import { userProfileStore } from '../stores/userProfileStore';
  import CloseX from './CloseX.svelte';
  import DevotionalsTab from './devotionals/DevotionalsTab.svelte';
  import ActivePlan from './plans/ActivePlan.svelte';
  import PaceChoice from './plans/PaceChoice.svelte';
  import PlanBand from './plans/PlanBand.svelte';
  import PlanBuilder from './plans/PlanBuilder.svelte';
  import PlanManager from './plans/PlanManager.svelte';
  import SpeedTest from './plans/SpeedTest.svelte';
  import './plans/plans.css';

  export let isOpen = false;

  type Layout = 'line' | 'quarter' | 'month';
  const TABS = [['active', 'Active plan'], ['devotionals', 'Devotionals'], ['archive', 'Completed archive']] as const;

  let tab: (typeof TABS)[number][0] = 'active';
  let plans: SavedPlan[] = [];
  let archive: SavedPlan[] = [];
  let loaded = false;
  /** The plan on screen, or 'all'. */
  let selected = '';
  let creating = false;
  let recipe: Recipe = newRecipe(firstDay($todayStore));
  let timing = false;
  let congrats: SavedPlan | null = null;
  /** Goes up when the plan should go back to the day to read. */
  let jump = 0;
  let undo: { id: string; days: PlanDay[] } | null = null;
  let toast = '';
  let toastTimer = 0;
  let body: HTMLElement;

  $: signedIn = $userProfileStore.isSignedIn;
  $: today = $todayStore;
  $: current = plans.find((plan) => plan.id === selected);
  $: building = creating || plans.length === 0;

  /** In December a new plan starts in January. */
  function firstDay(from: string) {
    return from.slice(5, 7) === '12' ? `${Number(from.slice(0, 4)) + 1}-01-01` : from;
  }
  function say(text: string) {
    toast = text;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast = ''), 3500);
  }
  const toTop = () => body?.scrollTo({ top: 0 });

  // ── Settings and colors ──
  let choices = readChoices();
  let look = readLook();
  $: ({ pace, words, layout } = choices);
  $: perMinute = paceOf(pace, words);
  function readChoices(): { pace: Pace; words: number | null; layout: Layout } {
    const { pace = 'aloud', words = null, layout = 'line' } = getSettings().readingPlan ?? {};
    return { pace, words, layout };
  }
  function choose(next: Partial<typeof choices>) {
    choices = { ...choices, ...next };
    updateSettings({ readingPlan: { pace: choices.pace, layout: choices.layout, ...(choices.words ? { words: choices.words } : {}) } });
  }
  /** The reader's theme. A Custom one is worked out from its two colors. */
  function readLook(): { theme: string; style: string } {
    const theme = resolveTheme(getSettings().theme);
    if (theme !== 'custom') return { theme, style: '' };
    const { bgColor: bg, textColor: ink } = getCustomThemeSettings();
    const toward = (amount: number) => mix(bg, ink, amount);
    const colors = {
      bg, ink, on: ink, 'on-ink': bg, card: toward(0.05), plate: toward(0.12), line: toward(0.2), soft: toward(0.7), gold: ink,
    };
    return {
      theme: luminance(bg) > 0.4 ? 'light' : 'dark',
      style: Object.entries(colors).map(([name, color]) => `--${name}:${color}`).join(';'),
    };
  }
  function onSettings() {
    look = readLook();
    choices = readChoices();
  }

  // ── Loading ──
  /** Changes still being saved. Nothing is reloaded over them. */
  let writes = 0;
  let loads = 0;
  /** Finished plans already sent to the archive, so one that won't save isn't tried forever. */
  const archiving = new Set<string>();
  async function load() {
    if (!isOpen || !signedIn || writes) return;
    const mine = ++loads;
    try {
      const next = await Promise.all([Promise.all(activePlans().map(openPlan)), openArchive()]);
      // Something changed, or a newer load began, while this one was reading.
      if (mine !== loads || writes || !isOpen) return;
      [plans, archive] = next;
      if (selected !== 'all' && !plans.some((plan) => plan.id === selected)) selected = '';
      if (!selected || (selected === 'all' && plans.length < 2)) selected = plans.length > 1 ? 'all' : (plans[0]?.id ?? '');
      loaded = true;
      const finished = plans.find((plan) => !archiving.has(plan.id) && planProgress(plan.plan.days, today, 1).complete);
      if (finished) {
        archiving.add(finished.id);
        await write(async () => {
          await archivePlan(finished.id);
          congrats = finished;
        });
      }
    } catch (err) {
      console.error('[ReadingPlan] Could not open the plans:', err);
      say("Your plans couldn't be opened just now. Nothing has been changed.");
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  /** Saves one change after any before it, then shows what was saved. */
  async function write<T>(change: () => Promise<T>): Promise<T | undefined> {
    writes++;
    const mine = queue.then(change);
    queue = mine.catch(() => {});
    try {
      return await mine;
    } catch (err) {
      console.error('[ReadingPlan] Could not save:', err);
      say(err instanceof DOMException && err.name === 'QuotaExceededError'
        ? "This device is out of room, so that wasn't saved."
        : "That couldn't be saved. Please try again.");
      return undefined;
    } finally {
      writes--;
      await load();
    }
  }

  // Signed out: let go of this account's plans, so the next one never sees them.
  $: if (!signedIn) forget();
  function forget() {
    plans = archive = [];
    loaded = false;
    loads++;
  }

  let syncState: SyncState = syncService.getState();
  $: syncing = isSyncRunning(syncState);
  $: syncText = formatSyncLabel(syncState, signedIn);
  onMount(() => {
    let last = 0;
    window.addEventListener('settingsUpdated', onSettings);
    const unsubscribe = syncService.subscribe((state) => {
      syncState = state;
      const at = state.lastSyncedAt?.getTime() ?? 0;
      if (state.status !== 'idle' || at === last) return;
      last = at;
      void load();
    });
    return () => {
      unsubscribe();
      window.removeEventListener('settingsUpdated', onSettings);
    };
  });
  onDestroy(() => clearTimeout(toastTimer));

  // Only at the moment it opens: a sign-in finishing later must not wipe a half-made plan.
  let wasOpen = false;
  $: onOpenChange(isOpen);
  function onOpenChange(open: boolean) {
    const opened = open && !wasOpen;
    wasOpen = open;
    if (!open) {
      timing = creating = false;
      undo = congrats = null;
      toast = '';
    }
    if (!opened) return;
    // Signed out, Devotionals is the one tab that works.
    tab = signedIn ? 'active' : 'devotionals';
    recipe = newRecipe(firstDay($todayStore));
    onSettings();
    jump++;
  }
  // A reading asked for from elsewhere (Verse of the Day, a link, a reminder) opens on its tab.
  $: if (isOpen && $devotionalTarget) tab = 'devotionals';
  $: if (isOpen && signedIn) start();
  function start() {
    tidyPlans();
    void load();
    // Pull first: it says which plans the account still has, so one archived or
    // deleted on another device isn't sent back up.
    void syncService.forceSync(30_000).then(uploadMissingPlans);
  }
  // Ticks from Read Aloud, the reader or another device.
  $: if ($readingProgressVersion) void load();

  // ── Plans ──
  async function create(from: Recipe, plan: Plan) {
    const name = defaultName(from);
    const id = await write(() => createPlan(name, from, plan));
    if (!id) return;
    selected = id;
    creating = false;
    recipe = newRecipe(firstDay(today));
    toTop();
    say(`${name} is ready.`);
  }
  /** Catching up gives readings new places to be ticked, so ticks wait for it. */
  let arranging = false;
  function toggle(readings: Reading[], done: boolean) {
    if (!current || arranging) return;
    const { id } = current;
    const at = Date.now();
    for (const reading of readings) {
      reading.done = done ? today : undefined;
      reading.doneAt = done ? at : undefined;
    }
    undo = null;
    plans = plans.map((saved) => (saved.id === id ? { ...saved, plan: { ...saved.plan } } : saved));
    void write(() => tickReadings(id, readings, done, at));
  }
  async function arrange(view: SavedPlan, days: PlanDay[]) {
    arranging = true;
    let ok = false;
    await write(async () => {
      await saveDays(view, days);
      ok = true;
    });
    arranging = false;
    jump++;
    return ok;
  }
  async function useDays(days: PlanDay[]) {
    if (!current || arranging) return;
    const before = { id: current.id, days: current.plan.days };
    if (!(await arrange(current, days))) return;
    undo = before;
    say('Your plan is caught up.');
  }
  async function undoCatchUp() {
    if (!undo || !current || undo.id !== current.id || arranging) return;
    const { days } = undo;
    if (await arrange(current, daysToRestore(days, current.plan.days))) undo = null;
  }
  const rename = (id: string, name: string) => void write(() => renamePlan(id, name));
  const remove = (id: string) => void write(() => deletePlan(id));

  function open(reading: Reading) {
    for (const { id, name, plan } of plans) {
      const day = plan.days.find((item) => dayReadings(item).includes(reading));
      if (!day) continue;
      openReading(id, name, day, reading);
      close();
      return;
    }
  }

  $: congratsNumbers = congrats ? planProgress(congrats.plan.days, today, perMinute) : null;

  // ── Closing ──
  function close() {
    isOpen = false;
  }
  const backFromNew = mountStep(() => { creating = false; });
  const backFromTest = mountStep(() => { timing = false; });
  const backFromCongrats = mountStep(() => { congrats = null; });
  $: backFromNew.set(isOpen && creating && plans.length > 0);
  $: backFromTest.set(isOpen && timing);
  $: backFromCongrats.set(isOpen && !!congrats);

  // Escape closes it, unless something on top (a word card, the lookup card)
  // took the press first. The speed test closes itself.
  function onEscape(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isOpen || timing) return;
    e.preventDefault();
    if (congrats) congrats = null;
    else close();
  }
</script>

<svelte:window on:keydown={onEscape} />

{#if isOpen}
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div class="modal-overlay" class:over-parallel={$parallelStore.active} on:click={close}>
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div class="modal-content plan-window" data-theme={look.theme} style={look.style} on:click|stopPropagation>
      <header>
        <h2><BookOpenText size="1.1em" weight="bold" /> <span>{$userProfileStore.name ? `${$userProfileStore.name}'s Reading Plan` : 'Reading Plan'}</span></h2>
        <CloseX edge on:click={close} />
      </header>
      <div class="tabs" role="group" aria-label="Reading Plan">
        {#each TABS as [id, label]}
          <button type="button" class="tab" aria-pressed={tab === id} on:click={() => { tab = id; toTop(); }}>{label}</button>
        {/each}
      </div>

      <div class="body" bind:this={body}>
        {#if tab === 'devotionals'}
          <div class="devotionals"><DevotionalsTab /></div>
        {:else if !signedIn}
          <div class="plans wall">
            <BookOpenText size={48} weight="bold" />
            <p>Sign in to create and sync reading plans across all your devices.</p>
            <button type="button" class="main" on:click={() => { close(); profileModalStore.open(); }}>Sign in to continue <ArrowRight size="1em" weight="bold" class="ph-inline" /></button>
          </div>
        {:else if !loaded}
          <p class="plans soft show-late">Loading…</p>
        {:else}
          <div class="plans">
            {#if tab === 'archive'}
              {#if archive.length}
                <PlanManager plans={archive} {today} {perMinute} archive onDelete={remove} />
              {:else}
                <section class="card"><p>No finished plans yet. Finish one and it moves here.</p></section>
              {/if}
            {:else if building}
              <PlanBuilder
                bind:recipe
                {today} theme={look.theme} {layout} {perMinute}
                onLayout={(next) => choose({ layout: next })}
                onBack={plans.length ? () => (creating = false) : null}
                onCreate={create}
              >
                <PaceChoice slot="pace" {pace} speed={words} onPace={(next) => choose({ pace: next })} onTime={() => (timing = true)} />
              </PlanBuilder>
            {:else}
              <div class="row pills" class:several={plans.length > 1}>
                <button type="button" class="new-plan" on:click={() => { creating = true; toTop(); }}><Plus size={16} weight="bold" /> New plan</button>
                {#if plans.length > 1}
                  <button type="button" aria-pressed={!current} on:click={() => (selected = 'all')}>All plans</button>
                  {#each plans as saved (saved.id)}
                    <button type="button" aria-pressed={selected === saved.id} on:click={() => (selected = saved.id)}>{saved.name}</button>
                  {/each}
                {/if}
              </div>
              {#if current}
                <ActivePlan
                  saved={current}
                  {jump} {today} theme={look.theme} {layout} {perMinute}
                  onLayout={(next) => choose({ layout: next })}
                  onToggle={toggle}
                  onDays={useDays}
                  onUndo={undo?.id === current.id ? undoCatchUp : null}
                  onOpen={open}
                  onPlay={close}
                  onSync={() => void syncService.forceSync()}
                  {syncText} {syncing}
                  onRename={(name) => current && rename(current.id, name)}
                  onDelete={() => current && remove(current.id)}
                  onExport={(kind) => current && download((kind === 'json' ? planJson : planMarkdown)(current, today, perMinute))}
                >
                  <PaceChoice slot="pace" {pace} speed={words} onPace={(next) => choose({ pace: next })} onTime={() => (timing = true)} />
                </ActivePlan>
              {:else}
                <PlanManager
                  {plans} {today} {perMinute}
                  onSelect={(id) => { selected = id; toTop(); }}
                  onOpen={open}
                  onRename={rename}
                  onDelete={remove}
                />
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      <div class="plans">
        {#if toast}<div class="toast" role="status">{toast}</div>{/if}
        {#if timing}
          <SpeedTest
            onClose={() => (timing = false)}
            onUse={(speed) => {
              choose({ words: speed, pace: 'mine' });
              timing = false;
              say('Every minute now goes by your speed.');
            }}
          />
        {/if}
        {#if congrats && congratsNumbers}
          <div class="over" role="dialog" aria-modal="true" aria-label="Plan complete">
            <div class="card done">
              <Trophy size={52} weight="bold" />
              <p class="big">Plan complete</p>
              <p>You finished {congrats.name} on {longDate(today)}.</p>
              <PlanBand books={planBooks(congrats.plan)} height={16} />
              <p class="soft">{number(congratsNumbers.versesRead)} verses, {number(congratsNumbers.wordsRead)} words and {minutesText(congratsNumbers.minutesRead)} of reading over {count(congratsNumbers.daysTotal, 'day')}. It's in your Completed archive now.</p>
              <button type="button" class="main" on:click={() => (congrats = null)}>Done</button>
            </div>
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-overlay {
    position: fixed; inset: 0; z-index: 1000;
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
    background: rgba(0, 0, 0, 0.8);
  }
  /* Above Harmonies (8000) and the windows raised over it (8500), below Profile's 8800. */
  .modal-overlay.over-parallel { z-index: 8700; }
  .modal-content {
    position: relative; display: flex; flex-direction: column;
    width: 100%; max-width: 1180px; max-height: 100%; overflow: hidden;
    border: 1px solid var(--line); border-radius: 12px;
    background: var(--bg); color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  }
  @media (max-width: 700px) {
    .modal-overlay { padding: calc(env(safe-area-inset-top, 0px) + 6px) 6px calc(env(safe-area-inset-bottom, 0px) + 6px); }
  }

  /* The header and tabs follow Bar size. */
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex: none;
    padding: calc(10px * var(--bar-scale, 1)) calc(14px * var(--bar-scale, 1)) calc(6px * var(--bar-scale, 1));
  }
  h2 { display: flex; align-items: center; gap: 9px; min-width: 0; margin: 0; font-family: inherit; font-size: calc(20px * var(--bar-scale, 1)); font-weight: 600; }
  h2 :global(svg) { flex: none; }
  h2 span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tabs { display: flex; flex: none; gap: 5px; padding: 0 calc(14px * var(--bar-scale, 1)) calc(10px * var(--bar-scale, 1)); border-bottom: 1px solid var(--line); }
  .tab {
    flex: 1 1 0; min-width: 0; max-width: 190px; padding: calc(8px * var(--bar-scale, 1)) 4px;
    border: 1px solid var(--line); border-radius: 9px; background: transparent; color: var(--ink); cursor: pointer;
    font: inherit; font-size: calc(14px * var(--bar-scale, 1)); line-height: 1.2;
  }
  .tab[aria-pressed='true'] { background: var(--on); color: var(--on-ink); border-color: var(--on); }

  .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 14px; }
  .devotionals { max-width: 760px; margin: 0 auto; }
  .wall { display: grid; justify-items: center; gap: 16px; padding: 48px 20px; text-align: center; }
  .pills { margin-bottom: 14px; }
  .pills button { display: inline-flex; align-items: center; gap: 6px; }

  .toast {
    position: absolute; z-index: 3; left: 50%; bottom: 18px; transform: translateX(-50%);
    width: max-content; max-width: calc(100% - 28px); padding: 11px 16px; border-radius: 10px;
    background: var(--on); color: var(--on-ink);
  }
  .over { position: absolute; z-index: 4; inset: 0; display: grid; place-items: center; padding: 20px; background: rgba(0, 0, 0, 0.65); }
  .done { max-width: 400px; display: grid; gap: 12px; justify-items: center; text-align: center; padding: 26px 22px; }
</style>

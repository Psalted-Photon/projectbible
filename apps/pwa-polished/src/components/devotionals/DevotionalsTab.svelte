<script lang="ts">
  /**
   * Reading Plan → Devotionals. The way in to the devotionals, and where they
   * are set up. Works signed out; only the reminders need an account.
   *
   * Two states: the pack isn't installed (the shared Get packs card), or home (today's
   * readings, any other date, setup). An open reading covers the screen on
   * top of home, and closing it lands back here.
   */
  import { onMount } from 'svelte';
  import { SunHorizon, MoonStars, CalendarBlank, CalendarDots, CaretLeft, CaretRight } from 'phosphor-svelte';
  import {
    isDevotionalsInstalled,
    listWorks,
    clearDevotionalsCache,
    shiftDate,
    formatMonthDay,
    type DevotionalWork,
    type DevotionalSlot,
  } from '../../lib/devotionals/devotionalsData';
  import { currentSlotStore, todayMonthDay } from '../../lib/devotionals/slot';
  import { devotionalTarget, devotionalSettings, type DevotionalTarget } from '../../stores/devotionalStore';
  import { todayStore } from '../../stores/clockStore';
  import PackUpdateNotice from '../PackUpdateNotice.svelte';
  import GetPacksCard from '../GetPacksCard.svelte';
  import DevotionalReading from './DevotionalReading.svelte';
  import DevotionalReminders from './DevotionalReminders.svelte';
  import DevotionalCalendar from './DevotionalCalendar.svelte';

  let installed: boolean | null = null;
  let works: DevotionalWork[] = [];
  let open: DevotionalTarget | null = null;

  // The date the home view shows. Starts on today and follows midnight while it's still on today.
  let month = 1;
  let day = 1;
  let followingToday = true;
  $: today = (void $todayStore, todayMonthDay());
  $: if (followingToday) ({ month, day } = today);
  $: isToday = month === today.month && day === today.day;

  onMount(() => {
    // Settings may have been pulled from another device since the store was made.
    devotionalSettings.refresh();
    void refresh();
    const onPacks = () => { clearDevotionalsCache(); void refresh(); };
    window.addEventListener('packsUpdated', onPacks);
    return () => window.removeEventListener('packsUpdated', onPacks);
  });

  async function refresh() {
    installed = await isDevotionalsInstalled();
    works = installed ? await listWorks() : [];
  }

  // A reading asked for from elsewhere. Held until the pack is in, then opened and cleared.
  $: if ($devotionalTarget && installed) {
    open = $devotionalTarget;
    devotionalTarget.set(null);
  }

  $: openWork = open ? works.find((w) => w.workId === open!.workId) ?? null : null;

  function read(work: DevotionalWork, slot: DevotionalSlot) {
    open = { workId: work.workId, month, day, slot };
  }

  function moveDay(delta: number) {
    ({ month, day } = shiftDate(month, day, delta));
    followingToday = month === today.month && day === today.day;
  }

  function backToToday() {
    followingToday = true;
    ({ month, day } = today);
  }

  // This year's weekday for the date; Feb 29 in a year without one just gets its name.
  $: weekday = (() => {
    const d = new Date(new Date().getFullYear(), month - 1, day);
    return d.getMonth() === month - 1
      ? d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
      : formatMonthDay(month, day);
  })();

  let calendarOpen = false;

  function onPickDate(e: CustomEvent<{ month: number; day: number }>) {
    ({ month, day } = e.detail);
    followingToday = month === today.month && day === today.day;
    calendarOpen = false;
  }

  const SLOT_MODES: { id: 'morning' | 'evening' | 'both'; label: string }[] = [
    { id: 'morning', label: 'Morning' },
    { id: 'evening', label: 'Evening' },
    { id: 'both', label: 'Both' },
  ];
</script>

{#if installed === null}
  <p class="dt-muted show-late">Loading…</p>
{:else if !installed}
  <div class="dt-install">
    {#if $devotionalTarget}
      <p class="dt-note">Someone sent you a reading from these. Download them to open it.</p>
    {/if}
    <!-- The same card every feature shows for a missing pack. The tab reads
         the pack fresh on packsUpdated, so this one needs no restart. -->
    <GetPacksCard
      packs={['devotionals']}
      title="Devotionals"
      note="Spurgeon's Morning and Evening, his Faith's Checkbook, and Bagster's Daily Light on the Daily Path. A reading for every morning and evening of the year, and it all works offline."
    />
  </div>
{:else}
  <!-- A newer Devotionals pack on the release. The tab reads the pack fresh on
       packsUpdated, so the update needs no restart either. -->
  <PackUpdateNotice packs={['devotionals']} reloads />
  {#if open && openWork}
    <DevotionalReading
      work={openWork}
      target={open}
      on:close={() => (open = null)}
      on:step={(e) => (open = e.detail)}
    />
  {/if}
  <div class="dt-home">
    <div class="dt-date-row">
      <button class="dt-icon-btn" on:click={() => moveDay(-1)} aria-label="Previous day"><CaretLeft size={16} weight="bold" /></button>
      <button class="dt-date" class:open={calendarOpen} on:click={() => (calendarOpen = !calendarOpen)} aria-label="Pick a date">
        <CalendarDots size={17} weight="bold" />
        <span>{weekday}</span>
      </button>
      <button class="dt-icon-btn" on:click={() => moveDay(1)} aria-label="Next day"><CaretRight size={16} weight="bold" /></button>
      {#if !isToday}
        <button class="dt-today" on:click={backToToday}>Today</button>
      {/if}
      {#if calendarOpen}
        <div class="dt-calendar">
          <DevotionalCalendar {month} {day} on:pick={onPickDate} on:close={() => (calendarOpen = false)} />
        </div>
      {/if}
    </div>

    {#each works as work (work.workId)}
      <div class="dt-work">
        <div class="dt-work-head">
          <span class="dt-work-title">{work.title}</span>
          <span class="dt-work-author">{work.author}</span>
        </div>
        <p class="dt-work-about">{work.about}</p>
        <div class="dt-work-actions">
          {#if !work.hasSlots}
            <button class="dt-read" on:click={() => read(work, 'day')}>
              <CalendarBlank size={16} weight="bold" /> {isToday ? "Today's reading" : 'Read'}
            </button>
          {:else}
            {#if $devotionalSettings.slotMode !== 'evening'}
              <button class="dt-read" class:now={isToday && $currentSlotStore === 'morning'} on:click={() => read(work, 'morning')}>
                <SunHorizon size={16} weight="bold" /> Morning
              </button>
            {/if}
            {#if $devotionalSettings.slotMode !== 'morning'}
              <button class="dt-read" class:now={isToday && $currentSlotStore === 'evening'} on:click={() => read(work, 'evening')}>
                <MoonStars size={16} weight="bold" /> Evening
              </button>
            {/if}
          {/if}
        </div>
      </div>
    {/each}

    <section class="dt-setup">
      <h3>Setup</h3>

      <div class="dt-setting">
        <span class="dt-setting-label">Verse of the Day opens</span>
        <div class="dt-seg">
          {#each works as work (work.workId)}
            <button
              class:active={$devotionalSettings.mainWork === work.workId}
              on:click={() => devotionalSettings.update({ mainWork: work.workId })}
            >{work.shortTitle}</button>
          {/each}
        </div>
      </div>

      <div class="dt-setting">
        <span class="dt-setting-label">Readings</span>
        <div class="dt-seg">
          {#each SLOT_MODES as mode (mode.id)}
            <button
              class:active={$devotionalSettings.slotMode === mode.id}
              on:click={() => devotionalSettings.update({ slotMode: mode.id })}
            >{mode.label}</button>
          {/each}
        </div>
        <span class="dt-setting-hint">
          {#if $devotionalSettings.slotMode === 'both'}Morning until noon, evening after.{:else}Only the {$devotionalSettings.slotMode} reading, all day.{/if}
          Faith's Checkbook has one reading a day either way.
        </span>
      </div>

      <DevotionalReminders />
    </section>
  </div>
{/if}

<style>
  .dt-muted {
    color: color-mix(in srgb, var(--ink, #fff) 40%, transparent);
  }

  .dt-install {
    max-width: 440px;
    margin: 20px auto;
  }
  .dt-note {
    margin: 0 0 10px;
    text-align: center;
    color: var(--gold, #e6b84a);
  }

  .dt-date-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 16px;
  }
  .dt-icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 8px;
    background: color-mix(in srgb, var(--ink, #fff) 6%, transparent);
    border: 1px solid color-mix(in srgb, var(--ink, #fff) 10%, transparent);
    color: color-mix(in srgb, var(--ink, #fff) 80%, transparent);
    cursor: pointer;
  }
  .dt-date {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    height: 34px;
    padding: 0 8px;
    border-radius: 8px;
    background: none;
    border: 1px solid transparent;
    font-size: 0.95rem;
    font-weight: 700;
    color: color-mix(in srgb, var(--ink, #fff) 90%, transparent);
    cursor: pointer;
  }
  .dt-date :global(svg) {
    flex-shrink: 0;
    color: var(--gold, #e6b84a);
  }
  .dt-date span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dt-date:hover,
  .dt-date.open {
    background: color-mix(in srgb, var(--ink, #fff) 6%, transparent);
    border-color: color-mix(in srgb, var(--ink, #fff) 10%, transparent);
  }
  /* The calendar drops down from the middle of the date row, over the readings. */
  .dt-calendar {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    display: flex;
    justify-content: center;
  }
  .dt-calendar :global(.dc-panel) {
    position: relative;
  }
  .dt-today {
    background: none;
    border: 1px solid var(--gold, #e6b84a);
    color: var(--gold, #e6b84a);
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
  }

  .dt-work {
    padding: 14px 16px;
    margin-bottom: 12px;
    border-radius: 10px;
    background: color-mix(in srgb, var(--ink, #fff) 4%, transparent);
    border: 1px solid color-mix(in srgb, var(--ink, #fff) 8%, transparent);
  }
  .dt-work-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .dt-work-title {
    font-weight: 700;
    color: color-mix(in srgb, var(--ink, #fff) 92%, transparent);
  }
  .dt-work-author {
    font-size: 0.75rem;
    color: color-mix(in srgb, var(--ink, #fff) 45%, transparent);
  }
  .dt-work-about {
    margin: 6px 0 10px;
    font-size: 0.82rem;
    line-height: 1.45;
    color: color-mix(in srgb, var(--ink, #fff) 55%, transparent);
  }
  .dt-work-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .dt-read {
    display: flex;
    align-items: center;
    gap: 6px;
    background: color-mix(in srgb, var(--ink, #fff) 7%, transparent);
    color: color-mix(in srgb, var(--ink, #fff) 85%, transparent);
    border: 1px solid color-mix(in srgb, var(--ink, #fff) 12%, transparent);
    border-radius: 8px;
    padding: 8px 14px;
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
  }
  .dt-read.now {
    background: #e6b84a;
    color: #111;
    border-color: #e6b84a;
  }

  .dt-setup {
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid color-mix(in srgb, var(--ink, #fff) 8%, transparent);
  }
  .dt-setup h3 {
    margin: 0 0 12px;
    font-size: 0.95rem;
    color: color-mix(in srgb, var(--ink, #fff) 90%, transparent);
  }
  .dt-setup :global(.dt-setting) {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 16px;
  }
  .dt-setup :global(.dt-setting-label) {
    font-size: 0.8rem;
    font-weight: 600;
    color: color-mix(in srgb, var(--ink, #fff) 70%, transparent);
  }
  .dt-setup :global(.dt-setting-hint) {
    font-size: 0.75rem;
    color: color-mix(in srgb, var(--ink, #fff) 40%, transparent);
  }
  .dt-setup :global(.dt-seg) {
    display: flex;
    border: 1px solid color-mix(in srgb, var(--ink, #fff) 12%, transparent);
    border-radius: 8px;
    overflow: hidden;
  }
  .dt-setup :global(.dt-seg button) {
    flex: 1;
    background: none;
    border: none;
    border-right: 1px solid color-mix(in srgb, var(--ink, #fff) 12%, transparent);
    color: color-mix(in srgb, var(--ink, #fff) 65%, transparent);
    padding: 8px 6px;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
  }
  .dt-setup :global(.dt-seg button:last-child) {
    border-right: none;
  }
  .dt-setup :global(.dt-seg button.active) {
    background: rgba(230, 184, 74, 0.18);
    color: var(--gold, #e6b84a);
  }
</style>

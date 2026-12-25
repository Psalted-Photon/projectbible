/**
 * Dots in the big dialogs: Reading Plan, Profile, Advanced Search, the Verse of
 * the Day and the Harmonies picker. The reference works' lookup card is covered
 * by the Library tips, because it is the same view as their windows.
 *
 * Also the book color reminders on lists colored by book (reading plan rows,
 * search results), whose cards carry the color legend.
 */

import type { Tip } from '../types';

const area = 'Dialogs';

export const MODAL_TIPS: Tip[] = [
  // ── Reading Plan ─────────────────────────────────────────────────────────
  {
    id: 'plan-tabs',
    area,
    target: '.plan-window .tabs .tab',
    text: 'Active plan',
    exact: true,
    title: 'Three tabs',
    body: 'Follow the plans you’re on, read today’s devotional, or look back at the plans you’ve finished.',
  },
  {
    id: 'plan-create',
    area,
    target: '.plan-window .new-plan',
    title: 'Start a new plan',
    body: 'Pick a ready-made plan or build your own. You can follow more than one at once.',
  },
  {
    id: 'devo-read',
    area,
    target: '.dt-work .dt-read',
    title: 'Today’s devotional',
    body: 'Spurgeon’s Morning and Evening, his Faith’s Checkbook, and Daily Light on the Daily Path. Tap to read today’s.',
  },
  {
    id: 'devo-date',
    area,
    target: '.dt-date-row .dt-date',
    title: 'Any day of the year',
    body: 'Step a day at a time, or tap the date for a calendar.',
  },
  {
    id: 'devo-setup',
    area,
    target: '.dt-setup h3',
    title: 'Make it yours',
    body: 'Which devotional the Verse of the Day opens, morning and evening or just one, and a reminder at the time you choose.',
  },
  {
    id: 'devo-modern',
    area,
    target: '.dr-mode',
    title: 'Original or Modern',
    body: 'Spurgeon’s own words, or the same reading in today’s English.',
  },
  {
    id: 'plan-preset',
    area,
    target: '.plan-window .presets button',
    title: 'Pick a plan',
    body: 'Ready-made plans, from the whole Bible in a year to M’Cheyne and the Gospel Harmony. Start from one, then change anything below it.',
  },
  {
    id: 'plan-books',
    area,
    target: '.plan-window .plan-books button',
    title: 'Pick the books',
    body: 'Tap the books to include. Each wears its family color, the same as everywhere else in irisBible.',
    extra: 'colors',
  },
  {
    id: 'plan-generate',
    area,
    target: '.plan-window .create-plan',
    title: 'Create plan',
    body: 'The strip at the top already shows every day of it. This starts it.',
  },
  {
    id: 'plan-switch',
    area,
    target: '.plan-window .pills.several',
    corner: 'top-left',
    title: 'Your plans',
    body: 'Follow more than one plan at once. Switch between them here, or see them all together.',
  },
  {
    id: 'plan-start',
    area,
    target: '.plan-window .day-actions .main',
    title: 'Today’s reading',
    body: 'Opens the first reading. Where it ends there’s a button to carry on or tick the day off.',
  },
  {
    id: 'plan-mark-day',
    area,
    target: '.plan-window .day-actions .mark-day',
    title: 'Mark the day done',
    body: 'Marks all of the day’s reading as read in one go.',
  },
  {
    id: 'plan-views',
    area,
    target: '.plan-window .views',
    corner: 'top-left',
    title: 'Three views',
    body: 'A calendar, a day-by-day list, and Catch-up for when you’ve fallen behind.',
  },
  {
    id: 'plan-chapter',
    area,
    target: '.plan-window .list .open',
    title: 'A reading',
    body: 'Tick it once you’ve read it, or tap its name to open it. It wears its book’s family color.',
    extra: 'colors',
  },
  {
    id: 'plan-whole-day',
    area,
    target: '.plan-window .list .all',
    title: 'The whole day',
    body: 'Mark everything for that day read.',
  },
  {
    id: 'plan-catch-up',
    area,
    target: '.plan-window .ways',
    title: 'Catch up',
    body: 'Four ways to fit in what you missed. Each shows when you’d finish, and you can undo it.',
  },
  {
    id: 'plan-strip',
    area,
    target: '.plan-window canvas',
    corner: 'top-left',
    title: 'Every day of your plan',
    body: 'Each bar is a day: its height is how long it takes, and its color is what you’ll read. Tap one to see it.',
    extra: 'colors',
  },
  {
    id: 'plan-speed',
    area,
    target: '.plan-window .time',
    title: 'Your own reading speed',
    body: 'Read one passage and every minute in your plans goes by how fast you read.',
  },
  {
    id: 'plan-export',
    area,
    target: '.plan-window .tools h2',
    title: 'This plan',
    body: 'Rename it, save it as a file, sync it right now, or delete it.',
  },

  // ── Profile ──────────────────────────────────────────────────────────────
  {
    id: 'profile-sign-in',
    area,
    target: '.auth-panel .primary-btn',
    text: 'Sign in',
    exact: true,
    title: 'Sign in',
    body: 'Everything you have marked, written and planned, waiting on whichever device you pick up.',
  },
  {
    id: 'profile-create-account',
    area,
    target: '.auth-panel .secondary-btn',
    text: 'Create Account',
    exact: true,
    title: 'New here?',
    body: 'Sync every device, lock your journal behind a fingerprint, share plans and notebooks. Free, and takes a minute.',
  },
  {
    id: 'profile-tabs',
    area,
    target: '.tabs button',
    text: 'Highlights/Notes',
    exact: true,
    title: 'Everything of yours',
    body: 'Your reading plan, the verses you’ve highlighted and noted, your journal calendar, and your account settings.',
  },
  {
    id: 'profile-sync',
    area,
    target: '.profile-actions .sync-btn',
    title: 'Sync now',
    body: 'Syncs notes, highlights, bookmarks, journal, notebooks, reading plans, reading progress, settings and the Auto-Read Alarm across your devices.',
  },
  {
    id: 'profile-saved-verses',
    area,
    target: '.svp-root .svp-pills',
    corner: 'top-left',
    title: 'Highlights and notes',
    body: 'Every verse you’ve highlighted, and every note. Tap one to go to it. The sort button on the right cycles Recent, Bible Order and Categories, which groups verses by what their colors mean.',
  },
  {
    id: 'profile-journal-day',
    area,
    target: '.jc-root .cal-cell:not(.empty)',
    title: 'Your journal',
    body: 'A dot means you wrote that day. Tap any day to read the entry or start one.',
  },
  {
    id: 'profile-your-data',
    area,
    target: '.your-data .setting-label',
    title: 'Your Data',
    body: 'Download my data saves a copy of your notes, notebooks, highlights, journal, By Heart verses, reading plans and settings to a file. Restore from file adds anything missing and updates older copies, and deletes nothing on this device. Anyone who opens the file can read it, so keep it somewhere private.',
  },

  // ── Advanced search ──────────────────────────────────────────────────────
  {
    id: 'search-match-type',
    area,
    target: '.controls-panel select[title="How to match the search text"]',
    title: 'Match type',
    body: 'Anywhere in the verse, whole words only, or words that begin or end with your letters.',
  },
  {
    id: 'search-must',
    area,
    target: '.controls-panel .input-with-button',
    title: 'Must, and must not',
    body: 'Only find verses that also contain another word, or leave out verses that have one.',
  },
  {
    id: 'search-near',
    area,
    target: '.controls-panel .proximity-inputs',
    title: 'Words near each other',
    body: 'Find two words within a few words of each other.',
  },
  {
    id: 'search-help',
    area,
    target: '.controls-panel .help-btn',
    title: 'What’s this?',
    body: 'Every ? explains its option, with examples.',
  },
  {
    id: 'search-pattern',
    area,
    target: '.preview-panel .toggle-pattern',
    title: 'The pattern',
    body: 'See the exact search your choices add up to.',
  },
  {
    id: 'search-results-by-book',
    area,
    // Only book rows are colored; the rest carry an empty style attribute.
    target: '.tree-node .tree-label[style*="color"]',
    title: 'Results by book',
    body: 'Results are grouped by book, and each book wears its family color. Tap one to open its verses.',
    extra: 'colors',
  },

  // ── Verse of the Day ─────────────────────────────────────────────────────
  {
    id: 'votd-read',
    area,
    target: '.dg-card .dg-btn-primary',
    title: 'Read in context',
    body: 'Opens the verse in the reader, with the rest of its chapter around it.',
  },
  {
    id: 'votd-learn',
    area,
    target: '.dg-card .dg-btn-secondary',
    text: 'Learn by heart',
    exact: true,
    title: 'Learn by heart',
    body: 'Takes this verse to By Heart, ready to design its card and start memorizing it.',
  },

  // ── Harmonies ────────────────────────────────────────────────────────────
  {
    id: 'harmony-sets',
    area,
    target: '.hp-tabs .hp-tab',
    text: 'Sets',
    exact: true,
    title: 'Sets',
    body: 'Books that tell the same events, opened together.',
  },
  {
    id: 'harmony-sections',
    area,
    target: '.hp-tabs .hp-tab',
    text: 'The Harmony',
    exact: true,
    title: 'The Harmony',
    body: 'Robertson and Broadus’s Harmony of the Gospels, 185 sections in order. Pick one to read each Gospel’s telling of it together.',
  },
  {
    id: 'harmony-translations',
    area,
    target: '.hp-tabs .hp-tab',
    text: 'Translations',
    exact: true,
    title: 'Translations',
    body: 'The same passage in two to four translations, lined up verse by verse.',
  },
];

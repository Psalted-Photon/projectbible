/**
 * The guided tour's second half: what the packs switched on.
 *
 * Runs once Install All has finished and the app has restarted (or straight
 * after the first half, for someone who passed on the packs). Each section
 * checks for the pack it needs and quietly leaves itself out when it is
 * missing, so nobody is asked to tap Define with no dictionary behind it.
 * It ends on the Settings gear, where Tutorial Mode is turned off.
 */

import { get } from 'svelte/store';
import type { TourStep, StepContext } from './types';
import {
  find,
  inMainReader,
  nearestInMainReader,
  comfortablyOnScreen,
  boxOf,
  hasSize,
} from '../engine/targets';
import { tutorial } from '../state';
import { windowStore } from '../../lib/stores/windowStore';
import { navigationStore, availableTranslations } from '../../stores/navigationStore';
import { normalizeBookName } from '../../lib/bibleData';
import { isBibleReadingActive } from '../../lib/tts/readingEngine';
import { bibleFloating } from '../../lib/tts/playerDock';
import { packInstallFinished } from '../../adapters/db-manager';
import { installAll, packsStillToInstall, voicesStillToInstall, voiceDownloadsStillToGet } from '../../lib/packInstaller';
import { IS_ANDROID_APP } from '../../lib/platform';

/** Is this pack installed? Asked once per tour run. */
async function hasPack(ctx: StepContext, id: string): Promise<boolean> {
  ctx.tour.packs ??= {};
  if (ctx.tour.packs[id] === undefined) ctx.tour.packs[id] = await packInstallFinished(id);
  return ctx.tour.packs[id];
}

/** The answer `hasPack` already found, for card text that can't wait. */
function knownPack(ctx: StepContext, id: string): boolean {
  return ctx.tour.packs?.[id] === true;
}

async function missingInstalls(ctx: StepContext): Promise<number> {
  if (ctx.tour.missing === undefined) {
    const [packs, voices, voiceControl] = await Promise.all([packsStillToInstall(), voicesStillToInstall(), voiceDownloadsStillToGet()]);
    ctx.tour.missing = packs.length + voices.length + voiceControl.length;
  }
  return ctx.tour.missing;
}

/** The chapter the main reader is on. */
function currentSection(): HTMLElement | null {
  const { book, chapter } = get(navigationStore);
  return document.querySelector<HTMLElement>(
    `.main-content .chapter-section[data-book="${CSS.escape(normalizeBookName(book))}"][data-chapter="${chapter}"]`,
  );
}

/** A dropdown together with the button that opened it, so a second tap on the button can close it. */
function withTrigger(trigger: string, dropdown: string): Element[] | null {
  const list = inMainReader(dropdown);
  if (!list) return null;
  const button = inMainReader(trigger);
  return button ? [button, list] : [list];
}

/** Close a navbar dropdown the tour opened, if it is still open. */
function closeDropdown(trigger: string, dropdown: string): void {
  if (inMainReader(dropdown)) inMainReader(trigger)?.click();
}

const TRANSLATION_BUTTON = '.translation-dropdown-trigger .pill-btn';
const TRANSLATION_LIST = '.translation-dropdown.positioned';
const COMMENTARY_BUTTON = '.pill-comm';
const COMMENTARY_LIST = '.comm-dropdown.positioned';

/**
 * A verse to tap a word in. The one picked stays picked while it is still on
 * screen, so the spotlight doesn't hop between verses as the text settles.
 */
function verseToTap(ctx: StepContext): HTMLElement | null {
  const kept = ctx.tour.verse as HTMLElement | undefined;
  if (kept?.isConnected && hasSize(kept) && comfortablyOnScreen(boxOf(kept))) return kept;
  ctx.tour.verse = nearestInMainReader('.verse-text');
  return ctx.tour.verse;
}

/** The tap-a-word ring (or the classic toolbar, for people who chose that). */
function ring(): HTMLElement | null {
  return inMainReader('.toast');
}

/**
 * The window a commentary badge or a ◆ opens. There is one for both, and it
 * may already be open, so each section asks for it opened from its own marks.
 */
function annotationWindow(tab: 'commentary' | 'references'): HTMLElement | null {
  const open = get(windowStore).find((w) => w.contentType === 'annotation');
  return open?.contentState?.tab === tab ? find('.panel-annotation') : null;
}

function selectedAuthors(): string[] {
  return get(navigationStore).selectedCommentaryAuthors ?? [];
}

/** The commentary badges beside the verse nearest to where the person is reading. */
function badgesNearby(): Element[] | null {
  const first = nearestInMainReader('.anno-icon');
  if (!first) return null;
  const gutter = first.closest('.verse-gutter');
  return gutter ? Array.from(gutter.querySelectorAll('.anno-icon')).filter(hasSize) : [first];
}

function readAloudButton(): HTMLElement | null {
  const own = currentSection()?.querySelector<HTMLElement>('.tts-player');
  return own && hasSize(own) ? own : nearestInMainReader('.tts-player');
}

/** This chapter's way into the book introduction: the button on chapter 1, the (i) after. */
function bookIntroButton(): HTMLElement | null {
  const sel = '.book-intro-btn, .book-intro-info';
  const own = currentSection()?.querySelector<HTMLElement>(sel);
  return own && hasSize(own) ? own : nearestInMainReader(sel);
}

function ringBody(ctx: StepContext): string {
  const dictionary = knownPack(ctx, 'dictionary-en');
  const people = knownPack(ctx, 'people-biblical-v1');
  const encyclopedia = knownPack(ctx, 'encyclotopical');
  const lookup = !dictionary
    ? ''
    : people && encyclopedia
      ? 'Define looks the word up. On a person it becomes Bio, and on a place or topic Info, with Map beside it. '
      : 'Define looks the word up. ';
  return `${lookup}Highlight colors or underlines the words, Notes adds a note, Share sends the verse, Extend stretches the selection to another word you tap, and Verse selects the whole verse.`;
}

export const PART_TWO: TourStep[] = [
  {
    id: 'part-two-intro',
    checkpoint: true,
    onEnter: async (ctx) => {
      await missingInstalls(ctx);
    },
    title: (ctx) => (ctx.tour.missing ? 'A few packs aren’t in' : 'Your packs are in'),
    body: (ctx) =>
      !ctx.tour.missing
        ? 'Here’s what they switched on: more translations, the word ring, commentary, cross-references and Read Aloud.'
        : IS_ANDROID_APP
          ? 'Anything below that needs one gets skipped. They came with the app, so they can be unpacked now with no internet.'
          : 'Anything below that needs a missing pack gets skipped. Install the rest now (Wi-Fi is best), or as you go: the translation list and each feature offer their own downloads.',
    nextLabel: 'Let’s go',
    alt: {
      label: IS_ANDROID_APP ? 'Unpack now' : 'Install now',
      when: (ctx) => ctx.tour.missing > 0,
      run: () => {
        void installAll();
        tutorial.setStage('waiting');
      },
    },
  },

  // ── Translations ─────────────────────────────────────────────────────────
  {
    id: 'translations',
    checkpoint: true,
    target: () => inMainReader(TRANSLATION_BUTTON),
    reveal: true,
    skipIf: () => get(availableTranslations).length < 2,
    doneWhen: () => !!inMainReader(TRANSLATION_LIST),
    title: 'Translations',
    body: 'Tap here to switch Bibles.',
  },
  {
    id: 'translation-list',
    target: () => withTrigger(TRANSLATION_BUTTON, TRANSLATION_LIST),
    pad: 2,
    skipIf: () => !inMainReader(TRANSLATION_LIST),
    doneWhen: () => !inMainReader(TRANSLATION_LIST),
    onLeave: () => closeDropdown(TRANSLATION_BUTTON, TRANSLATION_LIST),
    title: 'Pick one',
    body: 'Tap a translation to read in it. Every window can read a different one.',
    nextLabel: 'Done',
  },

  // ── The word ring ────────────────────────────────────────────────────────
  {
    id: 'tap-word',
    checkpoint: true,
    onEnter: async (ctx) => {
      await Promise.all(
        ['dictionary-en', 'people-biblical-v1', 'encyclotopical'].map((id) => hasPack(ctx, id)),
      );
    },
    target: verseToTap,
    reveal: 'center',
    doneWhen: () => !!ring(),
    title: 'Tap a word',
    body: 'Tap any word in this verse.',
  },
  {
    id: 'ring',
    target: ring,
    pad: 4,
    skipIf: () => !ring(),
    doneWhen: () => !ring(),
    title: 'The word ring',
    body: ringBody,
  },
  {
    id: 'ring-close',
    // The whole reader is the hole: a tap anywhere on the page closes the ring.
    target: () => inMainReader('.bible-reader'),
    pad: -6,
    skipIf: () => !ring(),
    doneWhen: () => !ring(),
    title: 'Closing it',
    body: 'Tap anywhere on the page to close the ring.',
  },

  // ── Commentary ───────────────────────────────────────────────────────────
  {
    id: 'commentary',
    checkpoint: true,
    target: () => inMainReader(COMMENTARY_BUTTON),
    reveal: true,
    skipIf: async (ctx) => !(await hasPack(ctx, 'commentaries')) || selectedAuthors().length > 0,
    doneWhen: () => !!inMainReader(COMMENTARY_LIST),
    title: 'Commentary',
    body: 'Tap here to choose commentators to read alongside the text.',
  },
  {
    id: 'commentary-list',
    target: () => withTrigger(COMMENTARY_BUTTON, COMMENTARY_LIST),
    pad: 2,
    skipIf: () => !inMainReader(COMMENTARY_LIST),
    doneWhen: () => !inMainReader(COMMENTARY_LIST),
    onLeave: () => closeDropdown(COMMENTARY_BUTTON, COMMENTARY_LIST),
    title: 'Pick a few',
    body: 'Tick the commentators you want. Each one has its own color.',
    nextLabel: 'Done',
  },
  {
    id: 'commentary-badges',
    target: badgesNearby,
    reveal: 'center',
    waitMs: 5000,
    skipIf: async (ctx) => !(await hasPack(ctx, 'commentaries')) || selectedAuthors().length === 0,
    doneWhen: () => !!annotationWindow('commentary'),
    title: 'Commentary badges',
    body: () =>
      badgesNearby()
        ? 'A badge by a verse means that commentator wrote about it, in their color. Tap one to read it.'
        : 'Nobody you picked wrote on this chapter. Their badges show up by the verses they did write about.',
  },
  {
    id: 'commentary-panel',
    target: () => annotationWindow('commentary'),
    pad: 0,
    skipIf: () => !annotationWindow('commentary'),
    doneWhen: () => !annotationWindow('commentary'),
    title: 'What they said',
    body: 'The tabs switch between commentary and cross-references. Drag the window’s own bar to resize it, or tap ✕ to close.',
  },

  // ── Cross-references ─────────────────────────────────────────────────────
  {
    id: 'cross-references',
    checkpoint: true,
    target: () => inMainReader('.pill-refs'),
    reveal: true,
    skipIf: async (ctx) =>
      !(await hasPack(ctx, 'tsk-references')) || !!get(navigationStore).showReferences,
    doneWhen: () => !!get(navigationStore).showReferences,
    title: 'Cross-references',
    body: 'Tap to show cross-references: the other passages each verse echoes.',
  },
  {
    id: 'cross-reference-markers',
    target: () => nearestInMainReader('.anno-ref'),
    reveal: 'center',
    pad: 10,
    waitMs: 5000,
    skipIf: async (ctx) =>
      !(await hasPack(ctx, 'tsk-references')) || !get(navigationStore).showReferences,
    doneWhen: () => !!annotationWindow('references'),
    title: 'The ◆ markers',
    body: () =>
      nearestInMainReader('.anno-ref')
        ? 'A ◆ by a verse opens the passages linked to it. Tap one.'
        : 'Each ◆ by a verse opens the passages linked to it. They show up once this chapter’s links load.',
  },
  {
    id: 'cross-reference-panel',
    target: () => annotationWindow('references'),
    pad: 0,
    skipIf: () => !annotationWindow('references'),
    doneWhen: () => !annotationWindow('references'),
    title: 'Linked passages',
    body: 'Tap one to preview it, then tap the preview to go there. The trail in the top bar brings you back. Tap ✕ to close.',
  },

  // ── Read Aloud ───────────────────────────────────────────────────────────
  {
    id: 'read-aloud',
    checkpoint: true,
    target: readAloudButton,
    reveal: 'center',
    pad: 8,
    skipIf: () => !inMainReader('.tts-player') || get(isBibleReadingActive),
    doneWhen: () => get(isBibleReadingActive),
    title: 'Read Aloud',
    body: 'Tap the talking head and irisBible reads the chapter to you.',
  },
  {
    id: 'read-aloud-controls',
    target: () => inMainReader('.nav-tts'),
    reveal: true,
    // Pulled out into its floating pill, there is nothing up here to point at.
    skipIf: () => !get(isBibleReadingActive) || get(bibleFloating),
    title: 'While it reads',
    body: 'The controls wait up here: pause, jump to a verse, stop, carry on into the next chapter, and a sleep timer. Drag the tab under them to pull them out and leave them anywhere.',
  },

  // ── Book introductions ───────────────────────────────────────────────────
  {
    id: 'book-intro',
    target: bookIntroButton,
    reveal: 'center',
    pad: 8,
    skipIf: () => !bookIntroButton(),
    passThrough: false,
    title: 'About this book',
    body: 'Every book has an introduction: who wrote it, when, and why. It sits under the title of chapter 1, and behind the (i) beside the talking head on every chapter after.',
  },

  // ── Devotionals ──────────────────────────────────────────────────────────
  {
    id: 'devotionals',
    checkpoint: true,
    target: () => inMainReader('.pill-readingplan'),
    reveal: true,
    passThrough: false,
    title: 'Devotionals',
    body: 'Spurgeon’s Morning and Evening, his Faith’s Checkbook, and Daily Light: a reading for every day of the year. They’re in the Devotionals tab here, and the Verse of the Day opens today’s.',
  },

  // ── The newer windows ────────────────────────────────────────────────────
  // No pack check: each of these windows offers its own download when it opens.
  {
    id: 'more-windows',
    checkpoint: true,
    target: () => inMainReader('.pill-apps'),
    reveal: true,
    passThrough: false,
    title: 'More to open',
    body: 'This button also opens Connections, every cross-reference on one screen; the Timeline; the Family Tree; Harmonies, which line up books that tell the same events; and By Heart, for memorizing verses out loud. Voice Control can be turned on in Settings.',
  },

  // ── Finale ───────────────────────────────────────────────────────────────
  {
    id: 'finale',
    checkpoint: true,
    target: () => inMainReader('.pill-settings'),
    reveal: true,
    passThrough: false,
    title: 'Glowing dots mark everything else',
    body: 'Tap a lime dot anytime to see what it does. When you don’t need them anymore, turn Tutorial Mode off in Settings → General.',
    nextLabel: 'Finish',
  },
];

/**
 * Dots inside the reader's popups: highlight, share and its card designer, a
 * note, a footnote, the commentary and cross-reference window, the Translation card and the
 * interlinear layers. They only show while that popup is open, because only
 * then is there anything on top to put them on.
 */

import type { Tip } from '../types';

const area = 'Popups';

export const POPUP_TIPS: Tip[] = [
  // Highlight
  {
    id: 'highlight-repeats',
    area,
    target: '.hl-modal .hl-repeat-toggle',
    title: 'One word, or every repeat',
    body: 'Mark just this word, or every time it repeats.',
  },
  {
    id: 'highlight-meanings',
    area,
    target: '.hl-modal .hl-meanings-btn',
    title: 'Meanings',
    body: 'Shows what each color and line stands for in the color code, the same groups Highlights sorts by.',
  },
  {
    id: 'highlight-marker',
    area,
    target: '.hl-modal .hl-swatch-marker',
    title: 'Marker',
    body: 'Paint behind the words, like a highlighter pen.',
  },
  {
    id: 'highlight-text-color',
    area,
    target: '.hl-modal .hl-swatch-text, .hl-modal .hl-meaning-aa',
    title: 'Text color',
    body: 'Color the letters themselves instead.',
  },
  {
    id: 'highlight-underline',
    area,
    target: '.hl-modal .hl-swatch-underline',
    title: 'Underline',
    body: 'Underline or box the words, in any color. Mix it with a marker if you like.',
  },
  {
    id: 'highlight-remove',
    area,
    target: '.hl-modal .hl-btn-remove',
    title: 'Remove',
    body: 'Clears the marking from these words.',
  },

  // Share
  {
    id: 'share-include',
    area,
    target: '.sh-modal .sh-toggles',
    title: 'What goes with it',
    body: 'Add the translation’s name, and a link that opens the verse in irisBible.',
  },
  {
    id: 'share-copy',
    area,
    target: '.sh-modal .sh-btn-copy',
    title: 'Copy',
    body: 'Copies it, ready to paste anywhere.',
  },
  {
    id: 'share-send',
    area,
    target: '.sh-modal .sh-btn-share',
    title: 'Share',
    body: 'Sends it with your device’s own share menu: messages, email and your other apps.',
  },
  {
    id: 'share-card-tab',
    area,
    target: '.sh-modal .sh-tab',
    text: 'Card',
    exact: true,
    title: 'Card',
    body: 'Turns the verse into a picture you design, to send or save. Text is the plain words.',
  },

  // The card designer, in Share and in By Heart
  {
    id: 'card-preview',
    area,
    target: '.sc .sc-canvas',
    corner: 'top-left',
    title: 'Your card',
    body: 'Tap a word to make it bold, then the accent color, then both, then back to plain. With a picture behind it, drag to move the picture and pinch to zoom.',
  },
  {
    id: 'card-sections',
    area,
    target: '.sc .sc-sections',
    corner: 'top-left',
    title: 'Design it',
    body: 'Looks starts you from a finished style, and Font, Color, Background and Layout change the rest. The background can be a color, a gradient, a painting or your own photo, which is never uploaded.',
  },
  {
    id: 'card-send',
    area,
    target: '.sh-modal .sc-actions',
    title: 'Send it',
    body: 'Copy, save or share the finished picture. Which buttons show depends on your device.',
  },

  // A note
  {
    id: 'note-move',
    area,
    target: '.note-popup .note-header',
    title: 'Move it',
    body: 'Drag this bar to put the note wherever suits you.',
  },
  {
    id: 'note-resize',
    area,
    target: '.note-popup .corner-se',
    corner: 'top-left',
    title: 'Resize it',
    body: 'Drag a bottom corner or a side to make the note bigger or smaller.',
  },

  // Footnotes
  {
    id: 'footnote-go-there',
    area,
    target: '.footnote-card .fc-goto',
    title: 'Go there',
    body: 'Jump to this passage. The trail in the top bar brings you back.',
  },

  // The cross-reference and commentary window
  {
    id: 'sheet-tabs',
    area,
    // The last tab itself: the tab row stretches across the whole header, so its
    // own corner sits out by the verse title.
    target: '.panel-annotation .panel-tabs .tab-btn:last-child',
    title: 'Two tabs',
    body: 'Switch between cross-references and commentary for this verse.',
  },
  {
    id: 'sheet-passage',
    area,
    target: '.panel-annotation .ref-link-btn',
    title: 'A linked passage',
    body: 'Tap to preview the verse at the bottom of the window.',
  },
  {
    // The preview in both the cross-reference window and the book introduction.
    id: 'sheet-preview',
    area,
    target: '.pill-card .pill-verse-text',
    title: 'Go there',
    body: 'Tap the preview to open this passage in the reader. The trail in the top bar brings you back to this spot.',
  },

  // The card a whole verse's Translation button opens
  {
    id: 'translation-card',
    area,
    target: '.tc-card .tc-head',
    title: 'The same verses, in another Bible',
    body: 'Pick a translation to read these verses in it, right under where you’re reading. Once one is open, the chips along the top switch to another.',
  },

  // Interlinear layers
  {
    id: 'interlinear-presets',
    area,
    target: '.interlinear-popover .il-presets',
    title: 'Presets',
    body: 'Ready-made sets of layers: Minimal, Study and Scholar.',
  },
  {
    id: 'interlinear-layers',
    area,
    target: '.interlinear-popover .il-layers',
    title: 'Layers',
    body: 'Pick exactly what shows under each word: the English meaning, how it sounds, its dictionary form, its Strong’s number and its grammar.',
  },
];

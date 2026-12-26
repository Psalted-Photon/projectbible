# To-do list

Started 2026-12-25. The user calls an item by number in a new chat; nothing here is
started until they do. Each item says what they want, what happens today, where the
code is, and what is already decided, so it can be picked up cold.

Paths are relative to `apps/pwa-polished/src/` unless stated otherwise. Line numbers
were checked 2026-12-25 and will drift. "Not measured" means it was read from the
code, not seen on a device.

| # | Item | Size | Status |
|---|------|------|--------|
| 1 | Read Aloud stops to load, and lags the screen | Medium | Not started |
| 2 | Reading Plans 2.0 | Large | In the app 2026-12-25, waiting for the user to try it |
| 3 | Ring's Map button opens the real map | Small | Live 2026-12-25, waiting for the user to try it |
| 4 | Regions drawn as areas, not pins | Large | Live 2026-12-25, waiting for the user to try it |
| 5 | Quirinius has a bio the ring can't find | Small | Live 2026-12-25, waiting for the user to try it |
| 6 | KJV rendering pills become links | Small to medium | Live 2026-12-25, waiting for the user to try it |
| 7 | Mini commentary pill opens a normal window | Medium | Not started |
| 8 | Read Aloud says references and titles properly | Medium | Not started |

Items that go together: 1 and 8 both touch commentary reading but not the same code.

---

## 1. Read Aloud stops to load, and lags the screen

**Wants:** once it starts reading, it never stops to load. A longer wait before the
first word is fine. Must hold at faster speeds too (1.2x uses audio up faster).

**Two complaints, both this item**
- 2026-12-25: tapped a mini commentary pill, pressed Read Aloud, it spun, read about
  8 words, then went back to spinning. The user closed it. This was on the phone, with
  a natural voice, at normal 1.0x speed, so it isn't only a fast-playback problem.
- 2026-12-08: with the natural voices on the phone, scrolling sometimes stutters and
  windows and settings are laggy, mostly just after reading starts. That session
  stopped before any work happened.

**Today** (`lib/tts/readingEngine.ts`)
- `buildHeadStart` starts playing at 20 seconds of audio **or** after 6 seconds of
  waiting, whichever is first (`HEAD_START_SECONDS`, `HEAD_START_MAX_WAIT_MS`).
- Speed is not part of that decision. `rate` is only used in `pace`, after playback
  has begun. The speed slider goes from 0.5x to 1.5x.

**Likely cause of the 8 words (from the code, not measured)**
- A commentary's first two pieces are tiny: "Luke 2:2." and then "Adam Clarke,
  Clarke's Commentary." That is about 8 words.
- The next piece is up to 300 characters (`MAX_CHUNK_CHARS`), roughly 20 seconds of
  speech, and nothing can play until all of it is made.
- The 6-second clock also counts loading the voice. When it runs out with only the two
  tiny pieces ready, it plays them and then waits for the big one.

**Decided by the user 2026-12-25**
- Wait as long as needed. Once it starts, it doesn't stop.
- Show progress while it loads.
- While loading, and only then, show a "Switch to lighter voice" button. It opens the
  voice settings in front of the user, at the right spot, so they pick the lighter
  voice themselves. It doesn't switch for them.

**Rule to use instead of a flat "plus 20%"**
- Measure how fast this phone makes audio (`observedRate` already does) and compare it
  with the playback speed.
- Faster than playback: start once there is enough to cover making the next piece.
- Slower than playback: bank `length left x (1 - making speed / playback speed)`,
  plus 20%, before the first word.
- Also: make the first body pieces shorter, and don't count the title lines or the
  voice loading toward the wait.
- If the speed is raised while reading, work it out again.

**Watch for:** `HEAD_START_MAX_WAIT_MS` was put there on purpose so alarms start
quickly, and the alarm has its own saved opening. Don't slow the alarm down.

## 2. Reading Plans 2.0

**Wants:** a much better plan maker. Built in a lab page first, then moved into the app
when the user said it was ready.

**Today:** research and the full idea list are in
`~/.claude/plans/i-want-you-to-inherited-boole-of-ced18db5-cc8e-48c9-9b09-e399b5a78c37.md`.
Read it first.

**In the app since 2026-12-25.** It replaced the old Reading Plan window; the lab page is
gone. How it's put together is in `docs/FEATURES-REFERENCE.md`, section 13. Not tried on a
device yet.
- Everyone's existing plans are read as they were saved, never remade or converted.
- Section lengths: `lib/planMaker/sections.json`, made by
  `scripts/build-plan-sections.mjs` (rerun if the NET, its headings or the harmony change).
- M'Cheyne's table (`data/mcheyne.ts`) was checked against two copies. Exact over 365 days;
  any other length shares the same readings out in order.

**Decided by the user 2026-12-25**
- The long-chapter slider has two absolute ends, "Split it evenly" and "Keep it whole",
  with even steps between. No separate whole-chapters switch.
- The minutes a day show the real spread: about 12 at the split end, 7 to 16 at the
  whole end for one year.
- It replaces the app's old reading plans, so every old feature belongs in it, in the
  new look. The user loves stats and color.
- Don't show settings that are there but switched off. Leave them out instead.

**Different from the old window, on purpose**
- Backwards order really runs last chapter to first.
- A year is 365 days, not 366.
- Missed readings move when you catch up, instead of being listed on both days.
- "Days of their own" uses days off, then days after the end.
- Today doesn't count as behind until it's over.

**Known and left as is**
- A one-year plan takes 365 to 640 KB as saved.
- Unticking a chapter that the old catch-up had also put on a later day moves it to that day.

**Ideas not built:** true chronological order from the verse-level data, more or less on
chosen weekdays, plans about a person or topic, sharing a plan, Christmas and Easter
readings on their days.

## 3. Ring's Map button opens the real map

**Live 2026-12-25.** `case "map"` in `components/BibleReader.svelte` looks the
place up and calls `openMapWindow` with its type and `placeId`. The ring stays open if
all six windows are in use. A place with no position opens its article instead. The
small Map tab is still in the info card.

## 4. Regions drawn as areas, not pins

**Wants:** a region (Judea) shows as a colored area with a border. A settlement
(Nazareth) stays a pin.

**Decided by the user 2026-12-25**
- The tapped region is filled with color and has a border. Its neighbors are faintly
  outlined and named, so you can see where it sits.
- Idumea stays inside New Testament Judea, as Josephus counts it. Ezra keeps the
  smaller Persian Judea.

**Live 2026-12-25, all 5 steps, map pack uploaded.** Typechecked and built only; the user
is testing it by hand.

**How it behaves**
- The region is filled in one fixed color with a solid border, or a dashed one when the
  border is a rough guess. Up to six neighbors get a faint outline and a name.
- The book being read picks the era. If that era has no shape for the region, the
  closest era that has one is used. Job starts from the patriarchs.
- The 13 circle-only regions get a soft glow and a name.
- Tapping inside a drawn region or neighbor opens its card, since its dot is hidden.
- It is listed by name in the Layers panel, to switch it off. A new place, or moving the
  era slider, clears it.
- With the eras on, the slider moves to the book's era and the era's own lands stand in
  for the neighbors.
- Searching for a region on the map, and "show Judea on the map" by voice, draw it too.
- Old map pack, or no known shape (Beth-rehob, Nod): a pin, as before.
- Credits list Interactive Bible Map whenever one of its shapes is on the map. That list
  used to be read once and never updated, so the eras' sources never showed. Fixed.

**Where it is:** `lib/atlas/regions.js` (which era, which edge, which neighbors),
`lib/atlas/region-overlay.js` (drawing), `showRegion` in `lib/atlas/map.js`, `applyTarget`
in `components/AtlasPane.svelte`. `MapTarget.book` carries the book.

**What step 2 left in the pack**
- Every region outline (`region-<era>` layers) has `places`: the ids of every place it
  stands for, such as `["Judea 1"]`. `MapMarker.placeId` is the same id, so match on
  that and never on names. Shinar and Babylonia share one outline, so the outline's own
  `name` can differ from the word tapped.
- 22 regions now come from Interactive Bible Map. The list, and why others were left
  alone, is in `scripts/atlas/region-shapes.mjs`. Those outlines also carry
  `source: 'ibm'` and `certainty` (high, medium or low).
- A new `region-soft` layer holds 13 regions known only as a circle ("about 50 km around
  Mount Sinai"): a point with a `radius` in metres.
- 134 of the 149 regions have a shape, 98.3% of mentions. Beth-rehob and Nod have
  neither a shape nor a circle.
- Joshua's Goshen no longer uses Egypt's Goshen.
- Town test: `node scripts/atlas/checks/regions-check.mjs`. 242 checks, none failed.
- Rebuild order: `build-atlas-pack.mjs`, `build-atlas-packs.mjs`, `generate-manifest.mjs`.

**Left open**
- "Judea" sometimes means the whole land of the Jews (Luke 1:5, 4:44, 23:5). Those verses
  still draw the province.
- Zimri's glow is 650 km in every direction, so it says little.
- Idumea's shape is six rough points and reaches 1.6 km past Bethlehem.
- Places sent from the Timeline or a person's bio still get pins or no mark. Their packs
  use different place ids, and nothing is matched by name.
- The small Map tab in the encyclopedia still shows a pin.
- Rivers, valleys, seas and islands have the same pin problem. Regions first.

**Not covered:** the twelve tribes, and the kingdoms of Israel and Judah. No borders
found, and they aren't in the place list.

## 5. Quirinius has a bio the ring can't find

**Live 2026-12-25.** The other spellings are in `adapters/nameSpellings.ts`, about 150 of
them, found by setting every name in the NET, BSB and WEB beside the KJV's word for the
same Greek or Hebrew, then read through by hand. No pack rebuild. How the lookup works is
in `docs/FEATURES-REFERENCE.md`, section 25.
- A listed spelling only counts for someone in that verse or chapter.
- Someone in the verse now beats someone elsewhere in the chapter. That also fixed about
  20 names that opened the wrong person, such as "John" in John 1:42 (Peter's father).
- Left out on purpose: peoples (Israelites), titles (Rabbi, Teacher), and Joshua in Acts
  7:45 and Hebrews 4:8, where the KJV prints "Jesus".

**Left open**
- A tap stops at a hyphen, so "Ben-Hadad" is looked up as "Ben" or "Hadad" and finds no
  bio, in every translation. Only hyphenated names with a different KJV spelling are fixed.
- The LXX 2012 translation wasn't checked: it isn't in the Word Links pack.

## 6. KJV rendering pills become links

**Live 2026-12-25.** Code in `lib/strongs/kjvNames.ts`; see `docs/FEATURES-REFERENCE.md`,
section 25. The lookup was run over every pill against the packs:

| | Bio | Place | Encyclopedia | Plain |
|---|---|---|---|---|
| Greek | 430 | 167 | 88 | 132 |
| Hebrew | 3,929 | 1,312 | 395 | 477 |

- Counts are pills with a capital letter in them. "Plain" includes phrases like "without God".
- The person is the one in that number's own verses; others with the name are offered.
- Without the original-language texts installed, a person's name opens the best known one.

**Left open**
- Phrases with an ordinary word ("of Alexandria") and the KJV list's own misspellings
  ("Bartholomeus") stay plain.

## 7. Mini commentary pill opens a normal window

**Wants:** only the window changes. Tapping a small commentary pill in the text should
open something that behaves like every other window: resize it, slide it down until it
turns red, let go to close. What it shows stays exactly as it is now, and it stays
minimal, without the full Commentary window's options.

**Today:** it's `AnnotationPanel.svelte`, a sheet fixed at 52% of the screen height,
drawn by the reader itself. Real windows come from `windowStore` and `Window.svelte`,
which own the resizing and the red close zone.

**Keep the content as it is (decided by the user 2026-12-25)**
- It shows only the verse(s) the pill stands for, and only the commentaries switched on
  in the commentary toggles (`selectedCommentaryAuthors`, filtered in
  `rebuildCommentaryByVerse`, `components/BibleReader.svelte`). One switched on means
  only that one shows.
- With several switched on, it shows all of them, scrolled to the one tapped. The user
  wants the others there. Do not cut it down to the tapped author.
- Read Aloud goes through the ones shown, in order (`readParagraphs`). The user didn't
  ask to change this.

**Change:** a new minimal window type opened through `windowStore`, holding the same
content. The mini pills stay its only launch point: don't add it to the Windows menu
or anywhere else.

**Decided by the user 2026-12-25:** only one of these is ever open. Tapping another
pill switches the open window to that pill's verse, scrolled to that commentary, and
keeps the size the user set.

**Must keep working:** tappable references with the verse preview, tappable Greek and
Hebrew words, the glowing pill for the open commentary (`isOpenAnnotation`), the crumb
back to the same scroll spot, and Back closing the preview before the window.

**Assumed:** the ◆ cross-reference mark, which shares this sheet on a second tab, moves
into the same window, so the old sheet can be deleted. The ◆ mark still opens it.

## 8. Read Aloud says references and titles properly

**Wants**
- "(Jn 3:15)" is said "John three fifteen", for every book and every short form.
- Never "colon".
- A short pause before and after a reference.
- A pause after a title, before the commentary starts.

**Today** (`lib/tts/speechText.ts`)
- Only Bullinger's "#Joh 3:16|" style gets its full book name. Every other reference
  goes to the voice exactly as written, colon included. Whether any voice still says
  "colon" was not tested.
- The commentator's name is its own paragraph and gets a 0.7 second pause.
- Titles inside the text get none. The packs mark them with blank lines, and `tidy`
  turns blank lines into spaces, so "BORN AGAIN" runs straight into "The Lord does
  not respond". This affects KingComments, Adam Clarke, Aquinas, most of Matthew Henry
  and about half of Luther.

**Change**
- Find references with `findRefs` (`lib/bibleRefs.ts`), which already powers the links
  on screen, and say them with `spokenBookName` ("First John").
- Cover ranges ("3:15-17" is "three fifteen to seventeen"), lists ("3:15; 4:2"),
  "v. 3" as "verse 3", and forms with a period ("Rom. 8:28", "Ps. 119:5"), which the
  commentary matcher doesn't catch today.
- Turn blank lines into paragraph breaks, with a longer pause after a title.

**Watch for:** only change what is spoken, never the text on screen. Short forms that
are also words ("Is", "Am", "So", "He") must only count when a chapter and verse
follow. Devotionals use the same function, so they improve too.

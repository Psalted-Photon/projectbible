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
| 3 | Ring's Map button opens the real map | Small | Not started |
| 4 | Regions drawn as areas, not pins | Large | Data found, not started |
| 5 | Quirinius has a bio the ring can't find | Small | Not started |
| 6 | KJV rendering pills become links | Small to medium | Not started |
| 7 | Mini commentary pill opens a normal window | Medium | Not started |
| 8 | Read Aloud says references and titles properly | Medium | Not started |

Items that go together: 3 before 4 (4 shows up in the map that 3 opens). 5 and 6 share
the name lookup. 1 and 8 both touch commentary reading but not the same code.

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

**Wants:** tap Judea in Luke 2, tap Map on the ring, and the half-screen map window
opens straight away. Today it opens the info card on its small Map tab, and the real
map is one more tap from there.

**Today:** `components/BibleReader.svelte:6820`, `case "map"`. People already go
straight to the map window through `openMapWindow` (`lib/openMapWindow.ts`). Places
open `isbeModalStore` with `tab: 'map'` instead, which was a deliberate choice at the
time and is now reversed.

**Change:** for a place, look up its position and call `openMapWindow`, passing the
place's type and id so item 4 can use them. If all six windows are in use, keep the
ring open, as the people path does.

**Assumed:** the small Map tab stays in the info card for anyone already reading there.

## 4. Regions drawn as areas, not pins

**Wants:** a region (Judea) shows as a colored area with a border. A settlement
(Nazareth) stays a pin.

**Today**
- `openMapWindow` can already carry `placeType`, but `applyTarget`
  (`components/AtlasPane.svelte:336`) ignores it and calls `markPlace`, which always
  drops a pin. Judea's pin sits on Jerusalem.
- The map already ships region shapes, `public/atlas/ov-region-<era>.json`, from
  OpenBible (CC BY 4.0). They only draw as part of the era timeline
  (`lib/atlas/overlays.js:444`), which has a color per land already (`colourFor`).
- The place list has 148 regions. 107 match a shape by name. 41 don't, some only over
  spelling (Negev/Negeb, Iturea/Ituraea).

**Do not use our New Testament Judea shape.** It is a rough 13-point outline that also
covers Samaria, Nazareth and Capernaum. Checked by testing towns against it. Our
Galilee and Samaria shapes passed the same test. The Persian-era Judea did too, but it
is the smaller Persian province.

**Border data found 2026-12-25**

| Source | What it has | License |
|---|---|---|
| OpenBible (already in the app) | About 107 regions, many as nested "how sure" rings | CC BY 4.0 |
| [interactive-bible-map](https://github.com/jameshuangdevelop/interactive-bible-map), `data/geo/region-outlines.geojson` | 17 New Testament regions with a source and a confidence for each. Its Judea holds Jerusalem, Bethlehem and Hebron and leaves out Samaria and Galilee | ODbL 1.0 |
| Same project, `ancient-areas.geojson` | 28 provinces and kingdoms, including Galilee with Perea, and Philip's lands | ODbL 1.0 |
| Digital Atlas of the Roman Empire (already in the app) | 53 named provinces, about AD 200. Too late and too broad for Luke 2 | CC BY-SA 3.0 |
| [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) | World kingdoms and empires by year. Contents not checked for Israel and Judah | CC BY 4.0 |

ODbL asks for credit, and for any changed version of the data to stay under ODbL. The
map already uses AWMC data on the same terms. No ready-made set of the twelve tribes'
borders turned up; that needs its own search.

**Decided by the user 2026-12-25:** the tapped region is filled with color and has a
border. Its neighbors are faintly outlined and named, so you can see where it sits.

**Plan:** keep OpenBible as the base, take New Testament regions (Judea first) from
interactive-bible-map, and add a spelling table for the ones that don't match. Run the
town test on every shape before shipping it.

**Watch for**
- "Judea" sometimes means the whole land of the Jews (Luke 1:5, 4:44, 23:5), and its
  extent changed over time. The verse's era should pick the shape.
- Most ancient borders are approximate. The map draws uncertain ones dashed already.
- A region with no shape needs something other than a pin that looks exact.
- Rivers, valleys, seas and islands have the same pin problem. Regions first.

## 5. Quirinius has a bio the ring can't find

**Wants:** a Bio button on Quirinius in Luke 2:2 (NET).

**Today:** he does have a bio, filed under the KJV spelling "Cyrenius"
(`cyrenius_967` in the people pack) and already linked to Luke 2:2. The people list
has no "Quirinius", and the spelling matcher (`foldNameSpelling` in
`adapters/lexicon-lookup.ts`) can't bridge two names that different.

**Same gap elsewhere:** comparing Strong's with the people list found about 76 names in
the NET whose KJV spelling has a bio and whose NET spelling doesn't reach it: Phoebe
(Phebe), Clopas (Cleophas), Oholiab (Aholiab), Zebidah (Zebudah). The list has false
hits (Rabbi, Egypt, Syria, Greece), so go through it by hand.

**Change:** a small list of other spellings in the code, used by both `lookupPerson`
and `resolveClickedPersonId`. No pack rebuild.

## 6. KJV rendering pills become links

**Wants:** in Strong's G2958, tapping the "Cyrenius" pill under KJV renderings opens
his bio.

**Today:** the pills are plain text (`components/strongs/StrongsEntry.svelte:486`).

**What the names lead to**

| | Names in pills | Bio | Place | Encyclopedia only | Nothing |
|---|---|---|---|---|---|
| Greek | 719 | 433 | 155 | 39 | 92 |
| Hebrew | 5,884 | 4,061 | 1,011 | 347 | 465 |

**Assumed:** people open their bio, places open their place article, names with only an
encyclopedia article open that, and everything else, including ordinary words like
"maimed", stays plain. Linked pills must look different from plain ones.

**Watch for:** the table matches by name only. Many people share a name, so use the
verses where that Strong's number appears to pick the right one, not the most famous.
Leave the usual crumb back to Strong's.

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

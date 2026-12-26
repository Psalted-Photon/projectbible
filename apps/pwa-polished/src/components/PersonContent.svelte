<script lang="ts">
  import { CaretRight, ArrowLeft, ArrowRight } from "phosphor-svelte";
  import { onMount, onDestroy, tick } from "svelte";
  import { packInstallFinished } from "../adapters/db-manager";
  import GetPacksCard from "./GetPacksCard.svelte";
  import { Tree } from "phosphor-svelte";
  import { get } from "svelte/store";
  import { BIBLE_BOOKS, normalizeBookName, getBookColor, bookInk, inkStyle } from "../lib/bibleData.js";
  import { renderVersePreviewHtml } from "../lib/verseRendering";
  import { eastonBio, type BioRef } from "../lib/eastonRefs";
  import { cardJumpToVerse, lookupReader, readerState, MAIN_READER } from "../stores/navigationStore";
  import { verseAtEnglishRef } from "../lib/companion";
  import { ENGLISH_NUMBERING } from "../lib/versification";
  import CompanionLine from "./CompanionLine.svelte";
  import EnglishChip from "./EnglishChip.svelte";
  import { windowStore } from "../lib/stores/windowStore";
  import { personModalStore } from "../stores/personModalStore";
  import { libraryPrefsStore } from "../stores/libraryPrefsStore";
  import { familyTreeStore } from "../stores/familyTreeStore";
  import { loadFamilyTree, familyTreeIds } from "../lib/familyTree/data";
  import IndexList from "./library/IndexList.svelte";
  import LibraryNavButtons from "./library/LibraryNavButtons.svelte";
  import LibraryFace from "./library/LibraryFace.svelte";
  import WorkTabs from "./WorkTabs.svelte";
  import Gem from "./Gem.svelte";
  import { stoneForTribe } from "../lib/gems/stones";
  import { STONES as TREE_STONES } from "../lib/familyTree/config";
  import {
    openWorkSubject,
    openWorkIndex,
    carriedWorks,
    isStrongsStop,
    returnToStrongs,
    type StrongsStop,
    type WorkKey,
  } from "../lib/openWork";
  import { peopleSource } from "../lib/library/source";
  import { reveal } from "../lib/motion";
  import {
    getPersonVerses,
    getPersonById,
    getPeopleNeighbors,
    relationId,
    resolveWorks,
    libraryLetterOf,
    type PersonRecord,
    type PersonLookupResult,
    type PersonRelation,
    type WorksResolution,
    type LibraryRow,
  } from "../adapters/lexicon-lookup.js";
  import CloseX from "./CloseX.svelte";
  import { mountDepth } from "../lib/back/backList";

  /**
   * A person's bio, independent of what is holding it. Three hosts: the word-study
   * modal (where a clicked name lands), a docked window pinned beside the reader,
   * and the People contents list. Same arrangement as IsbeContent, and for the
   * same reason — a bio should read the same wherever you opened it.
   */

  /** Modal path: the resolution a clicked word produced, homonyms and all. */
  export let lookup: PersonLookupResult | null = null;
  /** Library/window path: open this person directly. */
  export let personId: string | null = null;
  /** The word that was clicked, for the "multiple people named X" wording. */
  export let clickedWord = "";

  export let windowId: string | null = null;
  /** People walked through to reach this one, oldest first — the back trail. */
  export let initialTrail: TrailStop[] = [];
  export let onClose: (() => void) | null = null;
  /** Null pins the contents: there is nobody to carry. */
  export let onPopOut: ((snap: { personId: string; primaryName: string } | null) => void) | null = null;
  /** How far down the bio was, restored when you come back to this tab. */
  export let initialScrollTop = 0;
  /** Whose bio that offset was taken on. An offset belongs to the page it was
   *  measured on, so a different person starts at the top rather than partway
   *  down a bio of a different length. */
  export let initialScrollFor: string | null = null;
  /** Bio links already followed on that same person, so they come back dimmed. */
  export let initialVisited: string[] = [];
  /** Whether "Appears in N verses" was open, and which of its books — the
   *  offset was measured with them open, so they come back before it does. */
  export let initialShowVerses = false;
  export let initialExpandedBooks: string[] = [];
  /** Reports the view on the way out. */
  export let onSnapshot:
    | ((snap: {
        personId: string | null;
        trail: TrailStop[];
        scrollTop: number;
        visited: string[];
        showVerses: boolean;
        expandedBooks: string[];
      }) => void)
    | null = null;
  /** Hosts that draw their own header (the word-study modal) suppress ours. */
  export let showHeader = true;
  /** Lets a host with its own title bar follow which homonym is showing. */
  export let onPersonChange: ((p: PersonRecord | null) => void) | null = null;
  /**
   * Three props for the family tree's bio sheet (roadmap #25), all optional
   * so the two hosts that exist today — LookupModal and WindowContent —
   * don't have to change at all to keep behaving exactly as they do now.
   */
  /** When set, walking to a relative (openPerson) calls this instead of going
   *  through windowStore or personModalStore — the sheet owns its own person,
   *  not a docked window or the People modal. */
  export let onOpenPerson: ((id: string, name: string) => void) | null = null;
  /** When set, the card's "See on the tree" link (Phase 2 step 2) calls this
   *  instead of opening familyTreeStore directly — the sheet is already
   *  inside the tree, so there's nothing to open, only to close onto. */
  export let onShowOnTree: ((id: string) => void) | null = null;
  /** Hides the footer's previous/next arrows when false. An alphabetical
   *  neighbor means nothing when the card is sitting over a family tree. */
  export let showTurns = true;
  /** When set, a tap on the tribe's stone calls this instead of opening the
   *  tree — the tree's bio sheet, already over the tree, lights the tribe in
   *  place rather than opening a second tree. */
  export let onOpenTribe: ((tribe: string, personId: string) => void) | null = null;
  /** What scrolls, when it is not the card's own body: the tree's sheet, which
   *  scrolls the whole bio. The offset is read and put back on this. */
  export let scrollEl: HTMLElement | null = null;
  /** When set, a verse link's crumb carries whatever this makes of the bio's
   *  snapshot — the tree wraps it in its own, so the crumb reopens the tree. */
  export let crumbOrigin: ((snap: ReturnType<typeof viewSnapshot>) => unknown) | null = null;

  $: docked = !!windowId;

  let bodyEl: HTMLDivElement | null = null;

  onMount(() => {
    // Not awaited: the 🌳 badges only need familyTreeIds, which this fills in
    // once the data resolves, and People must not sit on a black screen for a
    // 130 KB fetch it might not even need this visit.
    loadFamilyTree().catch(() => {
      // No tree this session — the 🌳 badges simply never light up.
    });
  });

  // Which person, how you got to them, and how far down — enough to put the tab
  // back as it was. The other three works have always reported their trail;
  // People reported only the offset, so walking a family tree and stepping over
  // to another tab lost both the relative and the way back.
  /** Everything needed to put this bio back exactly as it is now. */
  export function viewSnapshot() {
    return {
      personId: person?.id ?? null,
      primaryName: title,
      trail,
      scrollTop: (scrollEl ?? bodyEl)?.scrollTop ?? 0,
      visited: [...visitedRefs],
      showVerses: showVerseList,
      expandedBooks: [...expandedBooks],
    };
  }

  onDestroy(() => onSnapshot?.(viewSnapshot()));

  let loaded: PersonRecord | null = null;
  let loading = false;
  /** Which homonym is on screen, when a clicked name matched several. */
  let chosenId: string | null = null;

  // A fresh lookup drops any homonym you had picked from the previous one.
  $: lookup, (chosenId = null);

  $: candidates = lookup ? [lookup.person, ...lookup.alternates] : [];
  $: person = lookup
    ? (candidates.find((p) => p.id === chosenId) ?? lookup.person)
    : loaded;

  // Contents open when there is nobody to show — which is how the People tile
  // starts — and the header's back and flip buttons swap between the two.
  let showContents = !lookup && !personId;

  // Load by id for the library path. The modal path arrives with its record.
  let loadedFor = "";
  $: if (personId && personId !== loadedFor) loadById(personId);

  async function loadById(id: string) {
    loadedFor = id;
    loading = true;
    // Cleared first: the previous person's card stayed up, looking like this
    // one, until the new record arrived.
    loaded = null;
    const record = await getPersonById(id);
    // Guard a slower load landing after you've moved on: it used to still
    // put its person up, only the spinner was guarded.
    if (loadedFor !== id) return;
    loaded = record;
    loading = false;
  }

  $: title = person ? person.displayTitle || person.name : peopleSource.label;
  $: onPersonChange?.(person);

  function formatYear(y: number | null | undefined): string {
    if (y === null || y === undefined) return "";
    return y < 0 ? `${-y} BC` : `${y} AD`;
  }
  function lifespan(p: PersonRecord | null): string {
    const b = formatYear(p?.birthYear);
    const d = formatYear(p?.deathYear);
    if (b && d) return `c. ${b} – ${d}`;
    if (b) return `b. c. ${b}`;
    if (d) return `d. c. ${d}`;
    return "";
  }

  // Easton's prose as paragraphs of plain text and scripture links, tinted and
  // followed the way the encyclopedia's are. eastonRefs keeps the references
  // the source tagged and places the bare ones it didn't — "(17:17-31)" in
  // Paul's bio is Acts — with eastonRefFixes.ts for the ones its rules miss.
  $: bio = eastonBio(person?.dictText, person ?? {});

  // Links already followed, dimmed so a long bio shows what you've worked
  // through — the encyclopedia's rule. They belong to the person they were
  // tapped on, and come back with the card when the back arrow reopens it.
  let visitedRefs = new Set<string>(initialVisited);
  let visitedFor: string | null = initialScrollFor;
  $: if (person && person.id !== visitedFor) {
    visitedFor = person.id;
    visitedRefs = new Set();
  }

  function followBioRef(ref: BioRef) {
    visitedRefs = new Set(visitedRefs).add(ref.key);
    navigateToVerse(ref.book, ref.chapter, ref.verse);
  }

  /** Parents come from two fields but read as one row. */
  $: parents = [...(person?.father ?? []), ...(person?.mother ?? [])];

  /**
   * The other names this person goes by.
   *
   * The pack packs them "Lord,Son,Lamb" with no spaces, and a line breaks at
   * whitespace — so Christ's twenty-nine titles were one unbreakable word that
   * ran off the side of the card with a scrollbar under it rather than wrapping.
   * The spaces are what let it wrap. Split the way the pack builder splits them,
   * so an alias with a space of its own — "Holy Ghost" — stays one name.
   */
  $: alsoCalled = (person?.alsoCalled ?? "")
    .split(/[,;]/)
    .map((n) => n.trim())
    .filter(Boolean);

  /**
   * The tribe, for the breastplate stone in the corner. Read off the pack's
   * own "Tribe of Judah" group rather than the family tree, so it shows the
   * moment the bio does, with no 130 KB tree load behind it. Anyone whose
   * group names no stone (no tribe, or Dinah) gets no stone.
   */
  $: tribe = person?.memberOf?.map(tribeOfGroup).find((t): t is string => !!t) ?? null;

  /** "Tribe of Judah" → "Judah", for a tribe that has a stone; else null. */
  function tribeOfGroup(group: string): string | null {
    const t = group.match(/^Tribe of (.+)$/)?.[1];
    return t && stoneForTribe(t) && TREE_STONES[t] ? t : null;
  }

  // --- Walking the family ------------------------------------------------
  /** One step of the back trail: enough to reopen that person, or the Strong's
   *  entry whose name was followed here. */
  type TrailStop = { personId: string; name: string } | StrongsStop;
  let trail: TrailStop[] = [...initialTrail];

  /** Open a relative. The pack stores their id as `slug`, so the tree walks.
   *  Leaves a crumb — a family tree is the one place you most want the way
   *  back, and without it the back arrow would have nothing to walk. */
  function openRelation(rel: PersonRelation) {
    const id = relationId(rel);
    if (!id || !person) return;
    trail = [...trail, { personId: person.id, name: title }];
    openPerson(id, rel.name);
  }

  function openPerson(id: string, name: string) {
    showContents = false;
    if (onOpenPerson) {
      // The sheet owns this instance's person directly — windowStore and
      // personModalStore are both left alone, so nothing outside the sheet
      // hears about this walk. Relatives, crumbs and the back trail keep
      // working regardless, because they're all local state (`trail`) that
      // every path through openPerson already updates the same way.
      onOpenPerson(id, name);
      return;
    }
    if (windowId) {
      windowStore.updateContentState(windowId, { personId: id, primaryName: name, trail });
    } else {
      // Tell the store, the way Topical tells its own. Setting the props here
      // and stopping was enough to redraw, but a tab switch unmounts this and
      // the store would still be holding whoever you started from — so the
      // relative you had walked to was simply lost on the way back.
      personModalStore.open({ personId: id, primaryName: name, clickedWord });
    }
  }

  /** Open from the contents or an arrow — a fresh start, no trail. */
  function jumpToPerson(id: string, name: string) {
    trail = [];
    openPerson(id, name);
  }

  function openFromContents(row: LibraryRow) {
    turnTo(true, () => jumpToPerson(String(row.id), row.name));
  }

  /**
   * Open the family tree on a person from the index, or (via the header
   * button) on the whole tree with nobody picked.
   *
   * `onLeave` is the People card's own close — passed on so that if the user
   * later leaves the tree for a verse (Phase 2), the card this was opened
   * from closes too rather than sitting underneath, already left behind.
   * Docked, there is no card to close: the window stays up the way tapping a
   * verse from a docked bio already leaves it up.
   */
  function openTreeOn(row?: LibraryRow) {
    familyTreeStore.open({ focusId: row ? String(row.id) : null, ...treeExit() });
  }

  /**
   * How the tree leaves this card when a link inside it goes to a verse: the
   * card closes (`onLeave`), and the crumb keeps what it was showing (`under`)
   * so walking back puts it under the tree again. Docked, neither: the window
   * stays up across the jump.
   */
  function treeExit() {
    if (docked) return { onLeave: null, under: null };
    return {
      onLeave: onClose,
      under: () => {
        const snap = viewSnapshot();
        return showContents || !snap.personId ? { surface: "peopleIndex" } : { surface: "person", snapshot: snap };
      },
    };
  }

  /** The card's own "See on the tree" link. Inside the bio sheet, the tree
   *  is already open underneath — onShowOnTree closes the sheet onto this
   *  person rather than opening a second tree over the first. Everywhere
   *  else, this is the same store.open the index and header buttons use. */
  function showOnTree() {
    if (!person) return;
    if (onShowOnTree) {
      onShowOnTree(person.id);
      return;
    }
    familyTreeStore.open({ focusId: person.id, ...treeExit() });
  }

  /** A tap on the tribe's stone: the tree, lit on this tribe up to God and
   *  framed on this person's line, with the tribe's card over it. */
  function openTribe(which: string | null = tribe) {
    if (!which || !person) return;
    if (onOpenTribe) return onOpenTribe(which, person.id);
    familyTreeStore.open({ tribe: which, focusId: person.id, ...treeExit() });
  }

  /** Step back to someone you came through. */
  function popTrailTo(index: number) {
    const stop = trail[index];
    if (!stop) return;
    trail = trail.slice(0, index);
    if (isStrongsStop(stop)) return returnToStrongs(stop, windowId);
    openPerson(stop.personId, stop.name);
  }

  // --- Page turns --------------------------------------------------------
  let neighbors: { prev: LibraryRow | null; next: LibraryRow | null } = { prev: null, next: null };

  $: if (person) loadNeighbors(person);
  else neighbors = { prev: null, next: null };

  async function loadNeighbors(p: PersonRecord) {
    const found = await getPeopleNeighbors(p.name.toLowerCase(), p.id);
    if (person?.id === p.id) neighbors = found;
  }

  $: contentsLetter = person ? libraryLetterOf(person.name.toLowerCase()) : null;

  /** Which row to land on and keep marked. People ids are strings, and the
   *  displayed person isn't always the personId prop — a homonym may have been
   *  picked — so this reads off `person`, not the prop. */
  $: contentsRowId = person?.id ?? null;

  // --- Back and flip -----------------------------------------------------
  // Back walks out one step at a time: a crumb off the trail, then the bio,
  // then the index. Flip turns the page over between the two, either way.
  $: canGoBack = !showContents && (trail.length > 0 || !!person);
  $: lastRead = $libraryPrefsStore.people.lastRead;
  $: canFlip = showContents ? !!person || !!lastRead : true;

  /** The page under the work tabs. Moving between the index and a person turns
   *  it over; a crumb or a relative changes it in place. */
  let face: { turn(toEntry: boolean, apply: () => void): void } | null = null;

  function turnTo(toEntry: boolean, apply: () => void) {
    if (face) face.turn(toEntry, apply);
    else apply();
  }

  function goBack() {
    if (trail.length) return popTrailTo(trail.length - 1);
    turnTo(false, () => (showContents = true));
  }

  /** Escape walks out one step, and reports whether it had anywhere to go — the
   *  modal shell closes the card only once this returns false. Same contract as
   *  IsbeContent and NavesContent. */
  export function handleBack(): boolean {
    if (!canGoBack) return false;
    goBack();
    return true;
  }

  // The phone's Back walks the back trail, as the back arrow does: each person
  // you followed is a step. Not the last step out to the contents, which you
  // never went through; once the trail is walked, Back closes the card (a
  // docked window stays). In the card and in a window alike.
  const backSteps = mountDepth(() => {
    if (showContents || !trail.length) return false;
    popTrailTo(trail.length - 1);
    return true;
  });
  $: backSteps.set(showContents ? 0 : trail.length);

  function flip() {
    if (!showContents) {
      turnTo(false, () => (showContents = true));
      return;
    }
    // Nothing loaded this session — flip to whoever you last had open.
    const last = lastRead;
    if (!person && last) {
      turnTo(true, () => jumpToPerson(String(last.id), last.name));
      return;
    }
    turnTo(true, () => (showContents = false));
  }

  // --- Recents -----------------------------------------------------------
  let rememberedId: string | null = null;
  $: if (person && person.id !== rememberedId) {
    rememberedId = person.id;
    libraryPrefsStore.markRead("people", {
      id: person.id,
      name: title,
      sortKey: person.name.toLowerCase(),
    });
  }

  // --- Bridges -----------------------------------------------------------
  // Same row of buttons every article carries, showing only what actually
  // exists for this name. The encyclopedia one used to be suppressed for
  // people; there was never a reason for that beyond the modal having nowhere
  // to put the bio while it was gone.
  // One resolver answers all of them at once and hands back ids rather than
  // booleans, so a control that lights up is guaranteed to open something.
  let works: WorksResolution | null = null;
  let worksCheckedFor = "";

  $: if (person) checkWorks(person);

  async function checkWorks(p: PersonRecord) {
    // Keyed on the id rather than the name: six people are called Mary and
    // twenty-six Zechariah, so a name would treat two different people as the
    // same subject and skip the re-check, leaving the previous one's works.
    const key = p.id;
    if (worksCheckedFor === key) return;
    worksCheckedFor = key;
    works = null;
    // Arrived here from another tab? Inherit the resolution we were opened from
    // rather than deriving a new one from a name that cannot tell Herods apart.
    const inherited = carriedWorks("people", p.id);
    // One that came from a name in a Strong's entry carries only that entry, for
    // the Strong's tab to lead back to; the other works are looked up here.
    if (inherited?.term) {
      works = inherited;
      return;
    }
    if (!p.name.trim()) return;
    try {
      const found = await resolveWorks(p.name);
      // Guard a slower lookup landing after you've moved on.
      if (worksCheckedFor !== key) return;
      works = pinPerson(inherited ? { ...found, strongs: inherited.strongs } : found, p);
    } catch {
      works = null;
    }
  }

  /** True when the person on screen was settled by something better than their
   *  name — the verse it was clicked in, a homonym you picked, or a relative
   *  you walked to. Only a bare name match leaves it genuinely open. */
  $: personIsSettled = lookup ? lookup.matchedByVerse || chosenId !== null : true;

  /**
   * Say *which* Herod this is.
   *
   * resolveWorks asks by name, and a name is not a person: "Herod" answers for
   * three men, and with no verse to go on the resolver hands back whichever of
   * them is mentioned most. The bio on screen was settled by better evidence
   * than that, so the resolution the tabs carry is corrected to name him and
   * the rest become his alternates. Without this, tabbing to another work and
   * back re-resolves the bare name and returns a different man.
   */
  function pinPerson(found: WorksResolution, p: PersonRecord): WorksResolution {
    const byName = found.person ? [found.person.person, ...found.person.alternates] : [];
    const seen = new Set([p.id]);
    const alternates = [...byName, ...candidates].filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
    return {
      ...found,
      // matchedByVerse is read for one thing — whether the homonym chips say
      // "other people named Herod" or "pick one" — and settled is the question
      // it is really asking. matchTier is left off rather than invented: no
      // tier was run here, we were told who this is.
      person: { person: p, alternates, matchedByVerse: personIsSettled },
    };
  }

  // This used to ask the dictionary for the whole name — "mary, mother of
  // jesus" — where the other works ask for the first word only, so the button
  // was quietly missing for anyone with a compound name.

  /**
   * The work tabs. Docked, this swaps what the window is showing and the window
   * stays put; otherwise it opens that work's card. Over the index there is no
   * subject to carry across, so the sibling opens on its own contents instead.
   *
   */
  function selectWork(work: WorkKey) {
    const opened = showContents
      ? openWorkIndex(work, windowId)
      : openWorkSubject(work, works, title, windowId);
    // Nothing there — leave what's on screen alone rather than closing onto it.
    if (!opened) return;
    // Nothing closes: a window changed in place, and the card keeps the same
    // frame with a different work inside it. That is what makes these tabs.
  }

  // --- Verse list --------------------------------------------------------
  let personVerses: { book: string; chapter: number; verse: number }[] = [];
  let versesLoaded = false;
  let versesLoading = false;
  let showVerseList = false;
  let expandedBooks = new Set<string>();
  let versePreviews: Record<string, string> = {};
  /** The translation the previews were read in, which decides whether English goes under them. */
  let previewTranslation = "";
  const bookOrder = new Map(BIBLE_BOOKS.map((b, i) => [b.name, i]));

  // Start the list over whenever the person changes, new lookup or homonym.
  $: person?.id, resetVerseList();
  function resetVerseList() {
    showVerseList = false;
    versesLoaded = false;
    versesLoading = false;
    personVerses = [];
    expandedBooks = new Set();
    versePreviews = {};
  }

  async function toggleVerseList() {
    showVerseList = !showVerseList;
    if (showVerseList && !versesLoaded && person) {
      versesLoading = true;
      personVerses = await getPersonVerses(person.id);
      versesLoaded = true;
      versesLoading = false;
    }
  }

  async function toggleBook(book: string, refs: { chapter: number; verse: number }[]) {
    if (expandedBooks.has(book)) {
      const next = new Set(expandedBooks);
      next.delete(book);
      expandedBooks = next;
      return;
    }
    await openBook(book, refs);
  }

  async function openBook(book: string, refs: { chapter: number; verse: number }[]) {
    expandedBooks = new Set(expandedBooks).add(book);
    const translation = readerState(docked ? MAIN_READER : get(lookupReader)).translation;
    previewTranslation = translation;
    const loadedText = await Promise.all(
      refs.map(async (r) => {
        const key = `${book} ${r.chapter}:${r.verse}`;
        if (versePreviews[key] !== undefined) return [key, versePreviews[key]] as const;
        const text = await verseAtEnglishRef(translation, book, r.chapter, r.verse);
        return [key, text] as const;
      }),
    );
    versePreviews = { ...versePreviews, ...Object.fromEntries(loadedText) };
  }

  $: versesByBook = (() => {
    const map = new Map<string, { chapter: number; verse: number }[]>();
    for (const v of personVerses) {
      const book = normalizeBookName(v.book);
      if (!map.has(book)) map.set(book, []);
      map.get(book)!.push({ chapter: v.chapter, verse: v.verse });
    }
    return [...map.entries()]
      .map(([book, refs]) => ({
        book,
        color: getBookColor(book),
        refs: refs.sort((a, b) => a.chapter - b.chapter || a.verse - b.verse),
      }))
      .sort((a, b) => (bookOrder.get(a.book) ?? 999) - (bookOrder.get(b.book) ?? 999));
  })();

  // --- Coming back ---------------------------------------------------------
  // A crumb or a tab switch reopens the card by id, and the bio loads after the
  // card is up — so the old restore, one tick after mount, scrolled an empty
  // card and you landed at the top. This waits for the person to be on the
  // page, opens the verse list and books the offset was measured with, and
  // only then puts the offset back. Once, for the first person shown.
  let restorePending = !!(initialScrollTop || initialShowVerses);
  $: if (restorePending && person && !loading) restoreView(person);

  async function restoreView(p: PersonRecord) {
    restorePending = false;
    // Only where it was measured. Restoring one bio's offset onto another's is
    // how you land halfway down a stranger.
    if (initialScrollFor && initialScrollFor !== p.id) return;
    // Lets the person's first render — and its verse-list reset — land first.
    await tick();
    if (initialShowVerses) {
      showVerseList = true;
      versesLoading = true;
      personVerses = await getPersonVerses(p.id);
      if (person?.id !== p.id) return;
      versesLoaded = true;
      versesLoading = false;
      await tick();
      const open = versesByBook.filter((g) => initialExpandedBooks.includes(g.book));
      await Promise.all(open.map((g) => openBook(g.book, g.refs)));
      if (person?.id !== p.id) return;
    }
    await tick();
    const scroller = scrollEl ?? bodyEl;
    if (scroller) scroller.scrollTop = initialScrollTop;
  }

  function navigateToVerse(book: string, chapter: number, verse: number) {
    // Same as the other works: the bio rides the crumb so walking back reopens
    // it, family-tree trail and scroll offset included.
    //
    // Docked there is nothing to reopen — the window stays up across the jump,
    // so a snapshot would only put a second copy of the bio on top of it. The
    // crumb itself still goes on: it walks the reader back either way. It goes
    // in the trail of the reader that opened the card.
    //
    // Inside the family tree's sheet, crumbOrigin wraps the bio in the tree's
    // own snapshot, so the crumb reopens the tree with this bio in its sheet.
    const snap = viewSnapshot();
    cardJumpToVerse(
      docked ? MAIN_READER : get(lookupReader),
      book,
      chapter,
      verse,
      docked ? undefined : crumbOrigin ? crumbOrigin(snap) : { surface: 'person', snapshot: snap },
      ENGLISH_NUMBERING,
    );
    // A pinned bio stays open across the jump — reading the passage beside the
    // person is the whole point of pinning it.
    if (!docked) onClose?.();
  }

  /** Pins the person the card holds — still loading, the one it was asked
   *  for — and with nobody at all, the contents. */
  function popOut() {
    const id = person?.id ?? personId;
    onPopOut?.(id ? { personId: id, primaryName: title } : null);
  }
</script>

<div class="person-content" class:docked class:hosted={!showHeader}>
  {#if showHeader}
    <!-- Hosted inside the word-study card, that card draws the tabs instead. -->
    <WorkTabs {works} current="people" onIndex={showContents} inWindow={docked} onSelect={selectWork} />
  {/if}
  <LibraryFace bind:this={face}>
  {#if showHeader}
    <div class="person-header" class:with-tree={showContents}>
      <div class="head-left">
        <LibraryNavButtons {canGoBack} {canFlip} onIndex={showContents} onBack={goBack} onFlip={flip} />
        <div class="head-text">
          <h2>{showContents ? peopleSource.label : title}</h2>
          <div class="sub">
            {#if showContents}
              {peopleSource.subtitle}
            {:else if person?.verseCount}
              {person.verseCount} verse{person.verseCount === 1 ? "" : "s"}
            {/if}
          </div>
        </div>
      </div>
      {#if showContents}
        <button class="tree-btn" on:click={() => openTreeOn()} aria-label="Open the family tree">
          Family Tree <Tree size={16} weight="bold" />
        </button>
      {/if}
      <div class="head-actions">
        {#if onPopOut}
          <button class="pop-btn" on:click={popOut} title="Pin beside the reader" aria-label="Pin beside the reader">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <rect x="3" y="4" width="18" height="16" rx="2" stroke-width="1.8" />
              <path d="M14 4v16" stroke-width="1.8" />
              <path d="M6.2 9.6L8.6 12l-2.4 2.4" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        {/if}
        {#if onClose}
          <CloseX edge on:click={() => onClose?.()} />
        {/if}
      </div>
    </div>
  {/if}

  {#if showContents}
    <IndexList
      source={peopleSource}
      onOpen={openFromContents}
      onOpenTree={openTreeOn}
      initialLetter={contentsLetter}
      initialRowId={contentsRowId}
    />
  {:else if loading}
    <div class="person-body"><p class="muted show-late">Loading…</p></div>
  {:else if !person}
    <div class="person-body">
      {#await packInstallFinished("people-biblical-v1").catch(() => false) then installed}
        {#if installed}
          <p class="muted">No bio for this name.</p>
        {:else}
          <GetPacksCard
            packs={["people-biblical-v1"]}
            title="Bios aren't installed yet"
            note="Every named person in Scripture: what their name means, when they lived, their family, and every verse they appear in."
          />
        {/if}
      {/await}
    </div>
  {:else}
    {#if trail.length}
      <nav class="trail" aria-label="Back trail">
        {#each trail as stop, i}
          <button class="crumb" on:click={() => popTrailTo(i)}>{stop.name}</button>
          <span class="crumb-sep"><CaretRight size="1em" weight="bold" class="ph-inline" /></span>
        {/each}
        <span class="crumb here">{title}</span>
      </nav>
    {/if}
    <div class="person-body" bind:this={bodyEl}>
      <div class="character-view">
        <!-- With a stone, the meaning and aliases share a band with it and
             stop short of it; the facts start below at full width, so a long
             list of children isn't squeezed for the stone's whole height. -->
        <div class="char-top" class:has-gem={!!tribe}>
          {#if tribe}
            <div class="tribe-gem"><Gem {tribe} size={96} stage={false} onTap={openTribe} /></div>
          {/if}
          {#if person.nameMeaning}
            <p class="char-meaning">“{person.nameMeaning}”</p>
          {/if}
          {#if alsoCalled.length}
            <p class="char-aka">Also called: {alsoCalled.join(", ")}</p>
          {/if}
        </div>

        <dl class="char-facts">
          {#if lifespan(person)}
            <dt>Lived</dt><dd>{lifespan(person)}</dd>
          {/if}
          {#if person.gender}
            <dt>Gender</dt><dd>{person.gender}</dd>
          {/if}
          {#if person.birthPlace?.name}
            <dt>Born</dt><dd>{person.birthPlace.name}</dd>
          {/if}
          {#if person.deathPlace?.name}
            <dt>Died</dt><dd>{person.deathPlace.name}</dd>
          {/if}
          {#if person.memberOf && person.memberOf.length}
            <!-- A tribe with a stone reads in its color on the tree and goes
                 where the stone goes. -->
            <dt>Member of</dt>
            <dd>
              {#each person.memberOf as group, i}
                {@const t = tribeOfGroup(group)}
                {#if t}
                  <button class="rel tribe-link" style="color: {TREE_STONES[t].lit}" on:click={() => openTribe(t)}>
                    {group}
                  </button>
                {:else}
                  {group}
                {/if}{i < person.memberOf.length - 1 ? ", " : ""}
              {/each}
            </dd>
          {/if}
          <!-- Relatives are links now: the pack has always carried their ids,
               it was only ever the name that got printed. -->
          {#if parents.length}
            <dt>Parents</dt>
            <dd class="rel-list">
              {#each parents as rel}
                <button class="rel" on:click={() => openRelation(rel)}>{rel.name}</button>
              {/each}
            </dd>
          {/if}
          {#if person.partners?.length}
            <dt>Partner{person.partners.length > 1 ? "s" : ""}</dt>
            <dd class="rel-list">
              {#each person.partners as rel}
                <button class="rel" on:click={() => openRelation(rel)}>{rel.name}</button>
              {/each}
            </dd>
          {/if}
          {#if person.children?.length}
            <dt>Children</dt>
            <dd class="rel-list">
              {#each person.children as rel}
                <button class="rel" on:click={() => openRelation(rel)}>{rel.name}</button>
              {/each}
            </dd>
          {/if}
          {#if person.siblings?.length}
            <dt>Siblings</dt>
            <dd class="rel-list">
              {#each person.siblings as rel}
                <button class="rel" on:click={() => openRelation(rel)}>{rel.name}</button>
              {/each}
            </dd>
          {/if}
          {#if $familyTreeIds.has(person.id)}
            <dt>Family tree</dt>
            <dd class="rel-list">
              <button class="rel" on:click={showOnTree}><Tree size={15} /> See on the tree</button>
            </dd>
          {/if}
        </dl>

        {#if person.verseCount}
          <div class="char-verses">
            <button class="char-verses-toggle" on:click={toggleVerseList}>
              <span class="char-verses-caret motion-caret" class:open={showVerseList}><CaretRight size="1em" weight="bold" /></span>
              Appears in {person.verseCount} verse{person.verseCount === 1 ? "" : "s"}
            </button>
            {#if showVerseList}
              <div in:reveal>
              {#if versesLoading}
                <p class="char-verses-loading show-late">Loading…</p>
              {:else}
                <div class="char-verses-books">
                  <EnglishChip shown={previewTranslation} bar />
                  {#each versesByBook as { book, refs, color }}
                    <div class="cv-book-group">
                      <button class="cv-book-header" on:click={() => toggleBook(book, refs)}>
                        <span class="cv-book-caret motion-caret" class:open={expandedBooks.has(book)} style="color:{color}"><CaretRight size="1em" weight="bold" /></span>
                        <span class="cv-book-name" style={inkStyle(color)}>{book}</span>
                        <span class="cv-book-count">({refs.length})</span>
                      </button>
                      {#if expandedBooks.has(book)}
                        <div class="cv-book-refs" in:reveal>
                          {#each refs as r}
                            <button
                              class="cv-ref"
                              style="border-left-color:{color}"
                              on:click={() => navigateToVerse(book, r.chapter, r.verse)}
                            >
                              <span class="cv-ref-label" style={inkStyle(color)}>{book} {r.chapter}:{r.verse}</span>
                              {#if versePreviews[`${book} ${r.chapter}:${r.verse}`]}
                                <span class="cv-ref-text">
                                  {@html renderVersePreviewHtml(versePreviews[`${book} ${r.chapter}:${r.verse}`])}
                                </span>
                              {/if}
                              <CompanionLine shown={previewTranslation} {book} chapter={r.chapter} verse={r.verse} englishRef />
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
              </div>
            {/if}
          </div>
        {/if}

        {#if bio.length}
          <div class="char-bio">
            {#each bio as para}
              <p>{#each para as piece}{#if piece.ref}{@const ref = piece.ref}<span class="bio-ref" class:visited={visitedRefs.has(ref.key)} style={bookInk(ref.book)} role="link" tabindex="0" on:click={() => followBioRef(ref)} on:keydown={(e) => e.key === "Enter" && followBioRef(ref)}>{piece.text}</span>{:else}{piece.text}{/if}{/each}</p>
            {/each}
          </div>
        {/if}


        {#if candidates.length > 1}
          <div class="char-alternates">
            <p class="char-alternates-label">
              {lookup?.matchedByVerse
                ? `Other people named “${clickedWord}”:`
                : `Multiple people named “${clickedWord}” — pick one:`}
            </p>
            <div class="char-alt-buttons">
              {#each candidates as cand}
                <button
                  class="char-alt-btn"
                  class:active={cand.id === person.id}
                  on:click={() => (chosenId = cand.id)}
                >
                  {cand.displayTitle || cand.name}
                  {#if cand.verseCount}<span class="char-alt-count">({cand.verseCount})</span>{/if}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    </div>

    <div class="person-footer">
      {#if showTurns && (neighbors.prev || neighbors.next)}
        <div class="turn">
          {#if neighbors.prev}
            {@const prev = neighbors.prev}
            <button class="turn-btn" on:click={() => openPerson(String(prev.id), prev.name)} title="Previous person">
              <ArrowLeft size="1em" weight="bold" class="ph-inline" /> <span class="turn-name">{prev.name}</span>
            </button>
          {:else}
            <span></span>
          {/if}
          {#if neighbors.next}
            {@const next = neighbors.next}
            <button class="turn-btn next" on:click={() => openPerson(String(next.id), next.name)} title="Next person">
              <span class="turn-name">{next.name}</span> <ArrowRight size="1em" weight="bold" class="ph-inline" />
            </button>
          {/if}
        </div>
      {/if}
      <p class="char-attribution">
        Character data: Theographic Bible Metadata (CC BY-SA 4.0); name meaning: Hitchcock's (public domain)
      </p>
    </div>
  {/if}
  </LibraryFace>
</div>

<style>
  .person-content {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    background: var(--background-color, #1e1e1e);
    color: var(--text-color, #fff);
  }
  .person-content.docked {
    height: 100%;
  }
  /* Inside the word-study modal the surrounding card paints the background and
     draws the header, so this one contributes neither. */
  .person-content.hosted {
    background: none;
  }

  .person-header {
    display: flex;
    /* Wraps so a narrow pane drops the title onto its own line rather than
       crushing it into a column of single letters — see IsbeContent. */
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: calc(12px * var(--bar-scale, 1));
    padding: calc(16px * var(--bar-scale, 1)) calc(18px * var(--bar-scale, 1)) calc(10px * var(--bar-scale, 1));
    border-bottom: 1px solid var(--border-color, #333);
    flex-shrink: 0;
  }
  /* Back/contents buttons and the title, kept together so the index view can
     center the Family Tree pill between them and the pin and close. */
  .head-left {
    display: flex;
    align-items: flex-start;
    gap: calc(12px * var(--bar-scale, 1));
    flex: 1 1 180px;
    min-width: 0;
  }
  .head-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  /* The index: equal side columns put the pill dead center of the header. */
  .person-header.with-tree {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
  }
  .person-header.with-tree .head-actions {
    justify-self: end;
  }
  .head-text h2 {
    margin: 0;
    font-size: calc(20px * var(--bar-scale, 1));
    line-height: 1.15;
    /* Only split a word that genuinely cannot fit; `anywhere` broke mid-word as
       soon as the column got tight, stacking long names one letter per line. */
    overflow-wrap: break-word;
  }
  .head-text .sub {
    margin-top: calc(4px * var(--bar-scale, 1));
    font-size: calc(12px * var(--bar-scale, 1));
    color: var(--text-muted, #999);
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: calc(8px * var(--bar-scale, 1));
    flex-shrink: 0;
  }
  /* Back trail — one row, scrolling sideways rather than wrapping, so walking
     a long family line never pushes the bio down the page. */
  .trail {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 18px 0;
    overflow-x: auto;
    white-space: nowrap;
    flex-shrink: 0;
    scrollbar-width: none;
  }
  .trail::-webkit-scrollbar {
    display: none;
  }
  .crumb {
    background: none;
    border: none;
    color: var(--color-primary, #4a90e2);
    font-family: inherit;
    font-size: 11px;
    padding: 0;
    cursor: pointer;
    max-width: 130px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .crumb.here {
    color: var(--text-muted, #999);
    cursor: default;
  }
  .crumb-sep {
    color: var(--text-muted, #666);
    font-size: 11px;
  }
  .pop-btn {
    background: none;
    border: none;
    color: var(--text-muted, #999);
    cursor: pointer;
    padding: calc(2px * var(--bar-scale, 1));
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }
  .pop-btn:hover {
    color: var(--color-primary, #4a90e2);
  }
  /* The way into the family tree: a soft green pill so it reads as a door. */
  .tree-btn {
    display: inline-flex;
    align-items: center;
    gap: calc(6px * var(--bar-scale, 1));
    padding: calc(5px * var(--bar-scale, 1)) calc(12px * var(--bar-scale, 1));
    border: none;
    border-radius: 999px;
    background: rgba(76, 175, 96, 0.18);
    color: #7fd08f;
    font-family: inherit;
    font-size: calc(13px * var(--bar-scale, 1));
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }
  .tree-btn:hover {
    background: rgba(76, 175, 96, 0.3);
    color: #a6e3b2;
  }

  .person-body {
    padding: 12px 18px;
    overflow-y: auto;
    flex: 1;
    min-height: 0;
  }
  .person-content.hosted .person-body {
    padding: 0;
    overflow: visible;
  }
  .muted {
    color: var(--text-muted, #999);
  }

  .person-footer {
    padding: 8px 18px 12px;
    border-top: 1px solid var(--border-color, #333);
    flex-shrink: 0;
  }
  .person-content.hosted .person-footer {
    padding: 12px 0 0;
  }
  .turn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 6px;
  }
  .turn-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    background: none;
    border: none;
    color: var(--text-muted, #999);
    font-family: inherit;
    font-size: 11px;
    padding: 0;
    cursor: pointer;
    min-width: 0;
  }
  .turn-btn:hover {
    color: var(--color-primary, #4a90e2);
  }
  .turn-btn.next {
    justify-content: flex-end;
    text-align: right;
  }
  .turn-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 12ch;
  }

  /* Everything below is the bio exactly as it looked inside the word-study
     modal, moved rather than restyled. */
  .character-view {
    padding: 4px 2px;
  }
  .char-top.has-gem {
    position: relative;
    min-height: 102px;
    padding-right: 106px;
  }
  .tribe-gem {
    position: absolute;
    top: 0;
    right: 0;
    line-height: 0;
  }
  .char-meaning {
    font-size: 16px;
    font-style: italic;
    color: #d8dbe0;
    margin: 0 0 8px;
  }
  .char-aka {
    font-size: 13px;
    color: #9aa0aa;
    margin: 0 0 12px;
    /* Backstop for a single alias longer than the card: break it rather than
       push the bio sideways. The list itself wraps on its own spaces. */
    overflow-wrap: break-word;
  }
  .char-facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 9px 16px;
    margin: 0 0 16px;
    line-height: 1.5;
  }
  .char-facts dt {
    font-weight: 600;
    color: #b8bdc6;
    font-size: 14.5px;
  }
  .char-facts dd {
    margin: 0;
    color: #ececf0;
    font-size: 14.5px;
  }
  .rel-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
  }
  .rel {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: none;
    border: none;
    padding: 0;
    color: #8bc34a;
    font-family: inherit;
    font-size: 14.5px;
    cursor: pointer;
    text-align: left;
  }
  .rel:hover {
    text-decoration: underline;
  }
  .char-bio p {
    color: #dfe2e8;
    font-size: 14px;
    line-height: 1.6;
    margin: 0 0 10px;
  }
  /* Scripture links in the bio, drawn as the encyclopedia draws its own: the
     book's color from getBookColor inline, a dotted underline, and lightened
     once followed so the book color still reads. */
  .bio-ref {
    cursor: pointer;
    border-bottom: 1px dotted currentColor;
  }
  .bio-ref.visited {
    opacity: 0.5;
  }
  .char-alternates {
    margin: 14px 0 4px;
    padding-top: 12px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
  }
  .char-alternates-label {
    font-size: 12px;
    color: #9aa0aa;
    margin: 0 0 6px;
  }
  .char-alt-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .char-alt-btn {
    padding: 4px 10px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 14px;
    background: rgba(255, 255, 255, 0.06);
    color: #dfe2e8;
    font-size: 12px;
    cursor: pointer;
    font-family: inherit;
  }
  .char-alt-btn.active {
    background: #4caf50;
    border-color: #4caf50;
    color: #fff;
  }
  .char-alt-count {
    opacity: 0.7;
    margin-left: 3px;
  }
  .char-attribution {
    margin: 0;
    font-size: 11px;
    color: #888;
  }
  .char-verses {
    margin: 0 0 16px;
  }
  .char-verses-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    background: none;
    border: none;
    color: #ececf0;
    font-size: 14.5px;
    font-weight: 600;
    cursor: pointer;
    padding: 4px 0;
    text-align: left;
    font-family: inherit;
  }
  .char-verses-caret {
    color: #8bc34a;
    font-size: 11px;
  }
  .char-verses-loading {
    color: #9aa0aa;
    font-size: 13px;
    margin: 6px 0 0 18px;
  }
  .char-verses-books {
    margin: 6px 0 0;
  }
  .cv-book-group {
    border-top: 1px solid rgba(255, 255, 255, 0.07);
  }
  .cv-book-header {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    background: none;
    border: none;
    color: #dfe2e8;
    font-size: 13.5px;
    cursor: pointer;
    padding: 7px 4px;
    text-align: left;
    font-family: inherit;
  }
  .cv-book-header:hover {
    background: rgba(255, 255, 255, 0.04);
  }
  .cv-book-caret {
    color: #8bc34a;
    font-size: 10px;
  }
  .cv-book-name {
    flex: 1;
  }
  .cv-book-count {
    color: #9aa0aa;
    font-size: 12px;
  }
  .cv-book-refs {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px 4px 10px 24px;
  }
  .cv-ref {
    display: block;
    width: 100%;
    text-align: left;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-left: 3px solid #8bc34a;
    border-radius: 5px;
    cursor: pointer;
    padding: 6px 9px;
    font-family: inherit;
  }
  .cv-ref:hover {
    background: rgba(255, 255, 255, 0.09);
  }
  .cv-ref-label {
    display: block;
    font-size: 12px;
    font-weight: 600;
    margin-bottom: 2px;
  }
  .cv-ref-text {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    color: #c2c6cd;
    font-size: 12.5px;
    line-height: 1.4;
  }

  /* Bar size: the header and tabs scale with --bar-scale (Settings →
     Appearance). The icons are sized by attribute, so they are resized here. */
  .person-header .pop-btn svg {
    width: calc(18px * var(--bar-scale, 1));
    height: calc(18px * var(--bar-scale, 1));
  }
  .person-header .tree-btn :global(svg) {
    width: calc(16px * var(--bar-scale, 1));
    height: calc(16px * var(--bar-scale, 1));
  }
</style>

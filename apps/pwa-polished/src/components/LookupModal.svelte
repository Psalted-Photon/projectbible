<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { get } from "svelte/store";
  import IsbeContent from "./IsbeContent.svelte";
  import NavesContent from "./NavesContent.svelte";
  import PersonContent from "./PersonContent.svelte";
  import LexicalContent from "./LexicalContent.svelte";
  import StrongsContent from "./strongs/StrongsContent.svelte";
  import { lookupStore } from "../stores/lookupStore";
  import { isbeModalStore, type IsbeModalState, type IsbeTab } from "../stores/isbeModalStore";
  import { navesModalStore, type NavesTab } from "../stores/navesModalStore";
  import { personModalStore } from "../stores/personModalStore";
  import { lexicalModalStore } from "../stores/lexicalModalStore";
  import { strongsModalStore } from "../stores/strongsModalStore";
  import { isbeReturnStore } from "../stores/isbeReturnStore";
  import { familyTreeStore, type TreeRestore } from "../stores/familyTreeStore";
  import {
    crumbArrival,
    lookupReader,
    registerScreenSurface,
    trailFor,
  } from "../stores/navigationStore";
  import { windowStore } from "../lib/stores/windowStore";
  import { closeLookupCard, openWorkIndex, type StrongsStop, type WorkKey } from "../lib/openWork";
  import PackUpdateNotice from "./PackUpdateNotice.svelte";
  import { backStep } from "../lib/back/backList";

  /** The packs behind each work, so the card can say when one has a new version. */
  const WORK_PACKS: Record<string, string[]> = {
    encyclopedia: ["encyclotopical"],
    topical: ["encyclotopical"],
    people: ["people-biblical-v1"],
    dictionary: ["dictionary-en", "lexical"],
    strongs: ["lexical"],
  };

  /**
   * The one lookup card.
   *
   * There used to be four of these, one per work, and switching tabs meant
   * closing one and opening another — you watched the card shut and a new one
   * slide up. Now the card is the constant and the work inside it changes,
   * which is what makes the tabs read as tabs. Each work still keeps its own
   * state in its own store, so the one you left is still there when you return.
   */
  $: work = $lookupStore;
  $: isbe = $isbeModalStore;
  $: naves = $navesModalStore;
  $: person = $personModalStore;
  $: lexical = $lexicalModalStore;
  $: strongs = $strongsModalStore;

  // The nav bar's back arrow reopens the encyclopedia where you left it and
  // leaves the detail in isbeReturnStore for us. Consumed once per open and
  // handed down as props: a one-shot breadcrumb, so reading it twice would
  // restore a stale view over a later article.
  let seenIsbe: IsbeModalState | null = null;
  let initialExpanded: Record<string, boolean> = {};
  let initialExpandedBooks: string[] = [];
  let initialVisited: string[] = [];
  let initialScrollTop = 0;
  $: if (isbe !== seenIsbe) {
    seenIsbe = isbe;
    initialExpanded = {};
    initialExpandedBooks = [];
    initialVisited = [];
    initialScrollTop = 0;
    if (isbe.isOpen && isbe.tab) {
      const restore = get(isbeReturnStore);
      isbeReturnStore.set(null);
      if (restore) {
        initialExpanded = { ...restore.expandedSections };
        initialExpandedBooks = [...restore.expandedBooks];
        initialVisited = [...restore.visited];
        initialScrollTop = restore.scrollTop;
      }
    }
  }

  /**
   * Where each work was when you last left it — the sub-tab, what was open, how
   * far down. Each content reports this on its way out, so coming back to a tab
   * lands where you were rather than at the top, the way browser tabs behave.
   * Dropped when the card closes, so reopening later starts clean.
   */
  let saved: Record<string, any> = {};

  // A name followed out of a Strong's entry arrives with its own way back, and
  // nothing of the last article is put back over it; the crumb home likewise
  // carries how that entry was left. Every other opening leaves both out.
  $: isbeSaved = isbe.trail ? null : saved.encyclopedia;
  $: strongsSaved = strongs.restore ?? saved.strongs;

  /**
   * Closing tears the content down, and tearing it down is exactly when it
   * reports where it was — which would refill this the moment after it was
   * emptied, and a later open would restore a place belonging to a different
   * subject. So while closing, the reports are ignored.
   */
  let closing = false;

  function remember(work: string, snap: any) {
    if (!closing) saved[work] = snap;
  }

  /**
   * Reopen a work when a breadcrumb walks back to it.
   *
   * The crumb carries the snapshot the content captured on its way out, which
   * is the same shape `saved` holds for tab-switch memory — so it is seeded
   * straight into there and the existing `initial*` props do the rest. Without
   * this the back step landed you on the passage with the card simply gone.
   *
   * Heard from any reader's trail, since the card can belong to a window. It
   * comes back answering to that reader.
   */
  $: {
    const arrival = $crumbArrival;
    const pending = (arrival?.origin ?? null) as { surface?: string; snapshot?: any } | null;
    const readerPending = arrival ? trailFor(arrival.readerId).pendingRestore : null;
    if (
      arrival &&
      readerPending &&
      pending?.snapshot &&
      ["naves", "person", "lexical", "isbe", "strongs", "familyTree"].includes(pending.surface ?? "") &&
      get(readerPending) === arrival.origin
    ) {
      readerPending.set(null);
      crumbArrival.set(null);
      lookupReader.set(arrival.readerId);
      restoreCard(pending);
    }
  }

  function restoreCard(pending: { surface?: string; snapshot?: any }) {
    if (pending.surface === 'familyTree') {
      restoreTree(pending.snapshot as TreeRestore, (pending as any).under ?? null);
    } else if (pending.surface === 'naves') {
      const snap = pending.snapshot;
      saved = { ...saved, topical: snap };
      navesModalStore.open({ topicId: snap.topicId, primaryName: snap.primaryName, tab: snap.tab ?? null });
    } else if (pending.surface === 'person') {
      const snap = pending.snapshot;
      saved = { ...saved, people: snap };
      personModalStore.open({ personId: snap.personId, primaryName: snap.primaryName });
    } else if (pending.surface === 'lexical') {
      const snap = pending.snapshot;
      saved = { ...saved, dictionary: { scrollTop: snap.scrollTop } };
      lexicalModalStore.open(snap.payload);
    } else if (pending.surface === 'isbe') {
      const snap = pending.snapshot;
      saved = { ...saved, encyclopedia: snap };
      isbeModalStore.open({ ...(pending as any).modal, tab: snap.tab ?? null });
    } else if (pending.surface === 'strongs') {
      const snap = pending.snapshot;
      saved = { ...saved, strongs: { ...snap, trail: snap.trail ?? [] } };
      strongsModalStore.open({ strongsId: snap.strongsId });
    }
  }

  /**
   * A crumb left from a link inside the family tree. The People card it was
   * opened over comes back first, as it was, and the tree opens over it —
   * so closing the tree afterwards lands on that card, as it did before.
   * Opened from a docked bio there is no card under it (`under` is null) and
   * the window stayed up across the jump.
   */
  async function restoreTree(tree: TreeRestore, under: { surface?: string; snapshot?: any } | null) {
    if (under?.surface === "peopleIndex") openWorkIndex("people", null);
    else if (under?.snapshot) restoreCard(under);
    // A tree still up (a voice command walked back under it) is closed first,
    // so the viewer mounts afresh and reads the snapshot.
    if (get(familyTreeStore).isOpen) {
      familyTreeStore.close();
      await tick();
    }
    familyTreeStore.open({
      restore: tree,
      onLeave: under ? close : null,
      under: under ? peopleUnderTree : null,
    });
  }

  /** The People card under the tree, as a crumb origin — or its contents. */
  function peopleUnderTree(): unknown {
    if (work !== "people") return null;
    return captureForCrumb()?.origin ?? { surface: "peopleIndex" };
  }

  function close() {
    closing = true;
    saved = {};
    // The subject the tabs were carrying goes with it.
    closeLookupCard();
    // The teardown lands in the flush after this returns; take the guard off
    // once it has been and gone.
    tick().then(() => {
      closing = false;
    });
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) close();
  }

  // The phone's Back closes the card, as a tap outside it does.
  const backStepCard = backStep(close);
  $: backStepCard.set(!!work);
  onDestroy(() => backStepCard.dispose());

  /** Move what's on screen into a docked window, exactly as it stands. Same
   *  edge convention throughout: beside the text on a wide screen, under it on
   *  a phone. */
  function newWindow(): string | null {
    const edge = globalThis.window.innerHeight > globalThis.window.innerWidth ? "bottom" : "right";
    // Null at the six-window cap. The caller leaves the card up rather than
    // closing it onto nothing.
    return windowStore.createWindow(edge, 50);
  }

  function popOutIsbe(snap: {
    primaryName: string;
    tab: IsbeTab;
    expanded: Record<string, boolean>;
    expandedBooks: string[];
    visited: string[];
    scrollTop: number;
    trail: ({ entryId: number | null; placeId: string | null; name: string } | StrongsStop)[];
  }) {
    const id = newWindow();
    if (!id) return;
    windowStore.setWindowContent(id, "isbe", {
      kind: isbe.kind,
      entryId: isbe.entryId,
      placeId: isbe.placeId,
      primaryName: snap.primaryName || isbe.primaryName,
      tab: snap.tab,
      expanded: snap.expanded,
      expandedBooks: snap.expandedBooks,
      visited: snap.visited,
      scrollTop: snap.scrollTop,
      trail: snap.trail,
    });
    close();
  }

  /** Pin a card that has no subject open — its A–Z contents go to the window. */
  function popOutIndex(work: WorkKey) {
    const id = newWindow();
    if (!id) return;
    openWorkIndex(work, id);
    close();
  }

  function popOutNaves(snap: {
    topicId: number;
    primaryName: string;
    tab: NavesTab;
    expanded: Record<string, boolean>;
    expandedBooks: string[];
    scrollTop: number;
    trail: { topicId: number; name: string }[];
  } | null) {
    if (!snap) return popOutIndex("topical");
    const id = newWindow();
    if (!id) return;
    windowStore.setWindowContent(id, "naves", { ...snap });
    close();
  }

  function popOutPerson(snap: { personId: string; primaryName: string } | null) {
    if (!snap) return popOutIndex("people");
    const id = newWindow();
    if (!id) return;
    windowStore.setWindowContent(id, "person", { ...snap });
    close();
  }

  function popOutStrongs(snap: { strongsId: string; tab: string; trail: { id: string; name: string }[] } | null) {
    if (!snap) return popOutIndex("strongs");
    const id = newWindow();
    if (!id) return;
    windowStore.setWindowContent(id, "strongs", { strongsId: snap.strongsId, tab: snap.tab, trail: snap.trail });
    close();
  }

  /**
   * What the card is showing, for a crumb to save when you leave by the trail.
   * Asked of the work in front at that moment, so walking back brings the card
   * back only if it was still up — closed, the crumb comes back without it.
   */
  function captureForCrumb() {
    if (!work) return null;
    const snap = content?.viewSnapshot?.() ?? null;
    let origin: unknown = null;
    if (work === "encyclopedia" && snap) {
      const { kind, entryId, placeId, primaryName } = isbe;
      origin = { surface: "isbe", modal: { kind, entryId, placeId, primaryName }, snapshot: snap };
    } else if (work === "topical" && snap) {
      origin = { surface: "naves", snapshot: snap };
    } else if (work === "people" && snap?.personId) {
      origin = { surface: "person", snapshot: snap };
    } else if (work === "dictionary") {
      const { selectedText, strongsId, morphologyData, lexicalEntries, wordLink } = lexical;
      origin = {
        surface: "lexical",
        snapshot: { payload: { selectedText, strongsId, morphologyData, lexicalEntries, wordLink }, scrollTop: snap?.scrollTop ?? 0 },
      };
    } else if (work === "strongs" && snap) {
      origin = { surface: "strongs", snapshot: snap };
    }
    return origin ? { kind: "library" as const, origin } : null;
  }

  // On the screen of whichever reader the card answers to, so only that
  // reader's crumbs save it and take it down.
  let unregisterSurface: (() => void) | null = null;
  $: {
    unregisterSurface?.();
    unregisterSurface = registerScreenSurface(
      {
        priority: 3,
        capture: captureForCrumb,
        close: () => {
          if (work) close();
        },
      },
      $lookupReader,
    );
  }
  onDestroy(() => unregisterSurface?.());

  // Escape walks the work back out — a crumb, then its contents — and only
  // takes the card down once there is nowhere left to go. The dictionary has no
  // back trail, so it closes on the first press.
  let content: { handleBack?: () => boolean; viewSnapshot?: () => any } | null = null;

  function onKeydown(e: KeyboardEvent) {
    // Already taken by a card on top of this one (a Greek word opened from a
    // definition): one press closed both.
    if (e.key !== "Escape" || !work || e.defaultPrevented) return;
    e.preventDefault();
    if (content?.handleBack?.()) return;
    close();
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if work}
  <div class="modal-backdrop" on:click={handleBackdropClick} role="presentation">
    <div class="modal-container">
      <PackUpdateNotice packs={WORK_PACKS[work] ?? []} />
      {#if work === "encyclopedia"}
        <IsbeContent
          bind:this={content}
          initialScrollTop={isbeSaved?.scrollTop ?? initialScrollTop}
          onSnapshot={(snap) => remember("encyclopedia", snap)}
          kind={isbe.kind}
          entryId={isbe.entryId}
          placeId={isbe.placeId}
          primaryName={isbe.primaryName}
          initialTab={isbeSaved?.tab ?? isbe.tab ?? null}
          initialExpanded={isbeSaved?.expanded ?? initialExpanded}
          initialExpandedBooks={isbeSaved?.expandedBooks ?? initialExpandedBooks}
          initialVisited={isbeSaved?.visited ?? initialVisited}
          initialTrail={isbe.trail ?? isbeSaved?.trail ?? []}
          onClose={close}
          onPopOut={popOutIsbe}
        />
      {:else if work === "topical"}
        <NavesContent
          bind:this={content}
          topicId={naves.topicId}
          primaryName={naves.primaryName}
          initialTab={saved.topical?.tab ?? naves.tab ?? null}
          initialExpanded={saved.topical?.expanded ?? {}}
          initialExpandedBooks={saved.topical?.expandedBooks ?? []}
          initialScrollTop={saved.topical?.scrollTop ?? 0}
          initialTrail={saved.topical?.trail ?? []}
          onSnapshot={(snap) => remember("topical", snap)}
          onClose={close}
          onPopOut={popOutNaves}
        />
      {:else if work === "people"}
        <PersonContent
          bind:this={content}
          lookup={person.lookup}
          personId={person.personId}
          clickedWord={person.clickedWord}
          initialTrail={person.trail ?? saved.people?.trail ?? []}
          initialScrollTop={saved.people?.scrollTop ?? 0}
          initialScrollFor={saved.people?.personId ?? null}
          initialVisited={saved.people?.visited ?? []}
          initialShowVerses={saved.people?.showVerses ?? false}
          initialExpandedBooks={saved.people?.expandedBooks ?? []}
          onSnapshot={(snap) => remember("people", snap)}
          onClose={close}
          onPopOut={popOutPerson}
        />
      {:else if work === "dictionary"}
        <LexicalContent
          bind:this={content}
          selectedText={lexical.selectedText}
          strongsId={lexical.strongsId}
          morphologyData={lexical.morphologyData}
          lexicalEntries={lexical.lexicalEntries}
          wordLink={lexical.wordLink ?? null}
          initialScrollTop={saved.dictionary?.scrollTop ?? 0}
          onSnapshot={(snap) => remember("dictionary", snap)}
          onClose={close}
        />
      {:else if work === "strongs"}
        <StrongsContent
          bind:this={content}
          strongsId={strongs.strongsId}
          search={strongs.search}
          initialTrail={strongsSaved?.trail ?? []}
          initialTab={strongsSaved?.tab ?? null}
          initialScrollTop={strongsSaved?.scrollTop ?? 0}
          initialScrollFor={strongsSaved?.strongsId ?? null}
          initialView={strongsSaved?.view ?? null}
          onSnapshot={(snap) => remember("strongs", snap)}
          onClose={close}
          onPopOut={popOutStrongs}
        />
      {/if}
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10001;
    padding: 16px;
    backdrop-filter: blur(3px);
    animation: fadeIn 0.2s ease-out;
  }
  /* The card's own background and text color come from whichever work is
     inside it, because each of them has to paint its own in a docked window
     too. */
  .modal-container {
    border-radius: 10px;
    width: min(720px, 100%);
    max-height: min(86vh, 900px);
    display: flex;
    flex-direction: column;
    box-shadow: 0 12px 48px rgba(0, 0, 0, 0.5);
    overflow: hidden;
    animation: slideUp 0.3s var(--ease-enter, ease-out);
  }
  /* Reduced motion: the card fades in without rising. Off: it is just there. */
  :global(:root[data-motion="reduced"]) .modal-backdrop,
  :global(:root[data-motion="reduced"]) .modal-container {
    animation: fadeIn var(--motion-fade-ms, 120ms) ease-out;
  }
  :global(:root[data-motion="off"]) .modal-backdrop,
  :global(:root[data-motion="off"]) .modal-container {
    animation: none;
  }
  /* Only on the way in. Switching tabs changes what is inside the card, not the
     card, so the motion must not replay — that replay is exactly what made the
     tabs look like they were closing and reopening the whole thing. */
  @keyframes fadeIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes slideUp {
    from {
      transform: translateY(20px);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }
</style>

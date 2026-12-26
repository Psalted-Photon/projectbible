<script lang="ts">
  import { ArrowRight, ArrowLeft, CaretRight, Play, Pause } from "phosphor-svelte";
  /**
   * The map's furniture: its navbar, its panels, its timeline and the panel for
   * whatever you tapped. The drawing itself lives in lib/atlas/map.js, which
   * knows nothing about any of this and talks back through callbacks.
   *
   * Split that way because the two halves have different problems. The drawing
   * has to be fast and correct; this has to survive being dragged to 380 pixels
   * wide inside a docked window, which is a thing the lab page never had to do.
   */
  import { onMount, onDestroy, tick } from 'svelte';
  import { fly } from '../lib/motion';
  import { get } from 'svelte/store';
  import 'leaflet/dist/leaflet.css';
  import ArtViewer from './ArtViewer.svelte';
  import GetPacksCard from './GetPacksCard.svelte';
  import { dragScroll } from '../lib/dragScroll';
  import { windowStore, type MapTarget } from '../lib/stores/windowStore';
  import { navigationStore } from '../stores/navigationStore';
  import { verseAtEnglishRef } from '../lib/companion';
  import { landingIn } from '../lib/versification';
  import CompanionLine from './CompanionLine.svelte';
  import EnglishChip from './EnglishChip.svelte';
  import { renderVersePreviewHtml } from '../lib/verseRendering';
  import { createAtlasMap, TILE_BASEMAPS } from '../lib/atlas/map.js';
  import { createResizeFit } from '../lib/atlas/fit';
  import { loadAtlasIndex, getAtlasJson, atlasInstalled, releaseAtlas } from '../lib/atlas/data';
  import { searchPlaces, placesInBounds, releasePlaceIndex } from '../lib/atlas/place-index';
  import { ScriptureSearch } from '../lib/atlas/search.js';
  import { groupByBook, bookName, distance, approxDistance, setDistanceUnits } from '../lib/atlas/places.js';
  import { getBookColor, inkStyle } from '../lib/bibleData';
  import { getSettings } from '../adapters/settings';
  import { loadTimeline, timelineInstalled, formatItemSpan, type TimelineItem } from '../lib/timeline/data';
  import CloseX from './CloseX.svelte';

  export let windowId: string | undefined = undefined;

  let root: HTMLDivElement;
  let mapEl: HTMLDivElement;
  let atlas: any = null;
  let resizeObserver: ResizeObserver | null = null;
  const fitter = createResizeFit(() => atlas?.resize());

  let loading = true;
  let missing = false;
  let error: string | null = null;

  let statusText = 'starting…';
  let statusBusy = true;

  let basemapKind = 'parchment';
  let mapOpacity = 100;
  let layerOpacity = 100;
  /** Lettering fades separately from the geography it sits on. */
  let textOpacity = 100;
  /** And today's borders separately from both. */
  let bordersOpacity = 100;
  let ageing = true;
  let playTimer: ReturnType<typeof setInterval> | null = null;
  let timelineOn = false;
  let eras: any[] = [];
  let eraIndex = 0;
  let era: any = null;
  let firstSurveyed = -1;
  let overlays: any[] = [];
  let showBiblical = true;
  let showLabels = true;
  let showEveryPlace = false;

  /** The era card, opened from the caption on the era bar. */
  let eraCardOpen = false;
  /** The note above the approximate-locations key, held open by a tap. */
  let approxTipPinned = false;
  let eraLands: { name: string; kind: string; bounds: any }[] = [];
  let eraTowns: any[] = [];
  let eraEvents: TimelineItem[] = [];
  let showAllTowns = false;
  /** The land singled out on the map from the card, by name. */
  let focusedLand: string | null = null;
  /** The Timeline pack's events, read once the card is first opened. */
  let timelineEvents: TimelineItem[] | null = null;
  let cardW = 0;
  let cardH = 0;
  let mapW = 0;
  let mapH = 0;
  /** Few places are worth a glance; the rest wait behind "show all". */
  const TOWNS_SHOWN = 8;

  let openPanel: 'basemap' | 'layers' | 'credit' | null = null;
  let searchOpen = false;
  let searchText = '';
  let searchFocused = false;
  let scriptureHits: any[] = [];
  let modernHits: any[] = [];
  let resultsOpen = false;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let scripture: any = null;

  /** What the reader tapped. Null when the panel is closed. */
  let info: any = null;
  /**
   * How wide the info panel actually is.
   *
   * Measured rather than taken from the stylesheet's 330px, because its
   * max-width squeezes it on a narrow window — and the map needs to know how
   * much of itself is covered, not how much it would be covered on a wide one.
   */
  let infoW = 0;
  let openBooks: Record<string, boolean> = {};
  /** The verse behind each reference, by OSIS id, in the reader's translation. */
  let versePreviews: Record<string, string> = {};
  /** The translation the previews were read in, which decides whether English goes under them. */
  let previewTranslation = '';

  /** The photograph being viewed full-screen, if any. */
  let viewing: any = null;

  /** The last handoff acted on, so a store write for pan/zoom doesn't re-fly. */
  let appliedTargetSeq = -1;

  $: windowState = windowId ? $windowStore.find((w) => w.id === windowId) : undefined;
  $: target = windowState?.contentState?.target as MapTarget | undefined;

  // The window says when it is being dragged. While it is, the map holds still
  // rather than redrawing the world under the pointer — see lib/atlas/fit.
  $: fitter.hold(Boolean(windowState?.isResizing));

  /**
   * The window's resize grip lies over this map along its inner edge, and it
   * takes every press in that band. The drawn map is meant to run under it — a
   * press there is a resize, which is the point — but a button half under it
   * starts a resize instead of pressing. So the chrome is inset clear of the
   * grip on whichever side it is on; the map itself is not.
   *
   * 26px is the inset Window.svelte gives the reference works for the same
   * reason. A bottom-docked window's grip lies along its own header, which is
   * already above it, so there is nothing to clear.
   */
  const GRIP_PX = 26;
  $: edge = windowState?.edge;
  $: gripStyle = [
    `--grip-l:${edge === 'right' ? GRIP_PX : 0}px`,
    `--grip-r:${edge === 'left' ? GRIP_PX : 0}px`,
    `--grip-b:${edge === 'top' ? GRIP_PX : 0}px`,
  ].join(';');

  // A handoff can arrive long after mount, because the reader reuses an open map
  // window rather than stacking a second one. Watching the seat here is what
  // makes the second and third handoff work as well as the first.
  // Not while it is still starting: the region shapes are not ready then, so a
  // region would land as a pin first. onMount acts on the target once it is up.
  $: if (atlas && !loading && target && target.seq !== appliedTargetSeq) applyTarget(target);

  $: approximate = timelineOn && era && era.confidence !== 'attested';
  // The key goes when the era card opens or a surveyed era arrives; its note goes with it.
  $: if (!approximate || cardShown) approxTipPinned = false;
  // Named so it is read again when any of them changes: what is owed a credit
  // is whatever is on the map right now, and `atlas` itself is only set once.
  $: sources = sourcesFor(openPanel, overlays, era, basemapKind);
  function sourcesFor(..._changed: unknown[]) {
    return atlas?.sources ?? [];
  }

  // Tell the map how much of itself the info panel is covering, so it can put
  // the city it just opened in the space that is left rather than underneath
  // the panel describing it. The panel's own offset from the edge goes in too,
  // and closing it reports zero without anything having to say so.
  //
  // The era card is reported the same way: beside the map on a wide window,
  // across its foot on a narrow or upright one.
  $: cardShown = eraCardOpen && timelineOn && era;
  $: atlas?.setReserved({
    right: info && infoW ? infoW + 10 + (edge === 'left' ? GRIP_PX : 0) + 14 : 0,
    left: cardShown && !compact && cardW ? cardW + 10 + (edge === 'right' ? GRIP_PX : 0) + 14 : 0,
    bottom: cardShown && compact && cardH ? cardH : 0,
  });

  /**
   * Upright or narrow: the card rises as a sheet across the bottom, and what it
   * sends the map to lands in the half above it. Otherwise it sits bottom-left
   * and the map uses the space to its right.
   */
  $: compact = mapW > 0 && (mapW < 720 || mapH > mapW);

  $: eraBooks = parseBooks(era?.books);

  // A land stays singled out only while the card that singled it out is open.
  $: if (!cardShown && focusedLand) {
    focusedLand = null;
    atlas?.clearLandFocus();
  }
  $: eraColour = (name: string) => atlas?.timeline?.colourFor(name)?.fill ?? '#8c4a3f';

  // The nav's Layer dial fades every overlay that is on, so it appears whenever
  // there is one to fade rather than only for the timeline it was written for.
  $: anyOverlayOn = overlays.some((ov) => ov.enabled);

  /**
   * Set on close. Opening the map takes several waits, and the pane can be
   * closed during any of them — after its clean-up has already run. Each wait
   * checks this, so a closed pane never goes on to build a map nobody sees,
   * start a resize watcher nothing stops, or reload the geometry just freed.
   */
  let destroyed = false;

  /** US or Metric, from Settings; every distance on the map follows it. */
  let units: 'us' | 'metric' = 'us';
  function readUnits() {
    units = getSettings().measureUnits === 'metric' ? 'metric' : 'us';
    setDistanceUnits(units);
  }
  readUnits();
  function closedMeanwhile(): boolean {
    if (!destroyed) return false;
    releaseAtlas();
    releasePlaceIndex();
    return true;
  }

  onMount(async () => {
    root.addEventListener('click', onClickCapture, true);
    window.addEventListener('settingsUpdated', readUnits);
    try {
      const installed = await atlasInstalled();
      if (destroyed) return;
      if (!installed) {
        missing = true;
        loading = false;
        return;
      }

      const index = await loadAtlasIndex();
      if (closedMeanwhile()) return;
      const saved = windowState?.contentState;

      atlas = createAtlasMap(mapEl, {
        getJson: getAtlasJson,
        index,
        placesInBounds,
        center: saved?.center ?? [31.8, 35.2],
        zoom: saved?.zoom ?? 5,
        onStatus: (text: string, busy: boolean) => { statusText = text; statusBusy = busy; },
        onBasemap: (kind: string) => { basemapKind = kind; },
        onEra: (next: any) => {
          era = next;
          eraIndex = atlas?.timeline?.index ?? 0;
          showAllTowns = false;
          focusedLand = null;
          eraEvents = eventsIn(era);
        },
        onEraDrawn: refreshEraCard,
        onLayers: () => {
          overlays = atlas?.overlays ?? [];
          timelineOn = Boolean(atlas?.timeline?.enabled);
          era = atlas?.timeline?.era ?? null;
          eraIndex = atlas?.timeline?.index ?? 0;
        },
        onPlace: (payload: any) => {
          // A measured line belongs to its card; another place taking the
          // panel takes the line off the map with it.
          if (info?.kind === 'measure') atlas?.cancelMeasure();
          info = payload;
          openBooks = {};
          versePreviews = {};
          // The first book opens by itself, so its verses are wanted straight
          // away; the rest wait until their group is opened.
          const first = versesByBook(payload.verses ?? [])[0];
          if (first) loadBookText(first);
        },
        onPoint: (payload: any) => {
          if (info?.kind === 'measure') atlas?.cancelMeasure();
          info = payload;
        },
        onMeasure,
        onView: persistView,
      });

      await atlas.start();
      // onDestroy has already called destroy() on this map.
      if (closedMeanwhile()) return;

      eras = atlas.eras;
      firstSurveyed = atlas.firstSurveyedIndex;
      overlays = atlas.overlays;

      // Search over Scripture's own places, so "Capernaum" and "Golgotha" find
      // something. The ancient names are fetched here rather than left to the
      // timeline's lazy load — 120 KB, and search should know Phrygia whether
      // or not anybody has switched the timeline on yet.
      const [places, ancient] = await Promise.all([
        getAtlasJson(index.biblicalPlaces.file),
        getAtlasJson(index.ancientNames.file),
      ]);
      if (closedMeanwhile()) return;
      scripture = new ScriptureSearch(places, ancient);

      // Leaflet never watches its own container, and docked that container
      // resizes every time the window's handle is dragged.
      resizeObserver = new ResizeObserver(() => fitter.request());
      resizeObserver.observe(mapEl);

      loading = false;
      if (target) applyTarget(target);
    } catch (err) {
      if (closedMeanwhile()) return;
      console.error('[atlas] failed to open', err);
      error = err instanceof Error ? err.message : String(err);
      loading = false;
    }
  });

  onDestroy(() => {
    destroyed = true;
    root?.removeEventListener('click', onClickCapture, true);
    window.removeEventListener('settingsUpdated', readUnits);
    if (playTimer) clearInterval(playTimer);
    playTimer = null;
    if (searchTimer) clearTimeout(searchTimer);
    resizeObserver?.disconnect();
    resizeObserver = null;
    fitter.stop();
    atlas?.destroy();
    atlas = null;
    // A reader who opens the map once should not carry its geometry and its
    // half-million places for the rest of the session.
    releaseAtlas();
    releasePlaceIndex();
  });

  /** Remember where the reader left the map, so a reload returns to it. */
  function persistView(centre: any, zoom: number) {
    if (!windowId) return;
    windowStore.updateContentState(windowId, { center: [centre.lat, centre.lng], zoom });
  }

  /**
   * Act on a handoff from the reader: drop the markers it sent and move to them.
   *
   * One marker is a place: a region is drawn as the area it covered, and
   * anything else gets a pin and the close-in treatment. Several is a person
   * — their places are scattered, so the useful view is all of them at once.
   */
  async function applyTarget(next: MapTarget) {
    appliedTargetSeq = next.seq;
    const yearShown = next.year != null && atlas ? showYear(next.year) : null;
    const markers = next.markers ?? [];
    if (!markers.length || !atlas) return;

    if (markers.length === 1) {
      const m = markers[0];
      if (m.placeId) {
        // A year sent along has picked the era already, so let it land first.
        const keepEra = yearShown !== null;
        await yearShown?.catch(() => {});
        if (!atlas || appliedTargetSeq !== next.seq) return;
        const drawn = await atlas.showRegion(m.placeId, { book: next.book, keepEra }).catch(() => false);
        if (drawn || !atlas || appliedTargetSeq !== next.seq) return;
      }
      atlas.markPlace(m.latitude, m.longitude, m.name);
    } else {
      void atlas.clearRegion();
      atlas.map.flyToBounds(
        markers.map((m) => [m.latitude, m.longitude]),
        { padding: [60, 60], maxZoom: 9, duration: 1 }
      );
    }
  }

  /**
   * Show the map as it was in a given year: the eras turned on and moved to
   * the one the year falls in, or the nearest where it falls between two.
   * Where map eras overlap, the one whose middle is closest wins. Sent by the
   * Timeline with an event's year.
   */
  async function showYear(year: number) {
    const list: any[] = atlas?.eras ?? eras;
    if (!atlas || !list.length) return;
    let best = 0;
    let bestScore = Infinity;
    list.forEach((e, i) => {
      const outside = year < e.year_start ? e.year_start - year : year > e.year_end ? year - e.year_end : 0;
      const score = outside * 1e6 + Math.abs((e.year_start + e.year_end) / 2 - year);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (!atlas.timeline?.enabled) {
      await atlas.setOverlayEnabled('eras', true);
      overlays = atlas?.overlays ?? [];
      timelineOn = Boolean(atlas?.timeline?.enabled);
    }
    await setEra(best);
  }

  // ---------------------------------------------------------------- navbar

  function togglePanel(which: typeof openPanel) {
    openPanel = openPanel === which ? null : which;
  }

  /** Set by a press that closed something on the map, for the click it makes. */
  let swallowMapClick = false;

  /**
   * A tap anywhere but the controls closes whatever is open.
   *
   * The panels are siblings of the navbar rather than children — they have to
   * be, or the navbar's own sideways scrolling would clip them — so the test
   * has to name them too. Checking only for `.nav` closed the layers panel on
   * the first switch you touched.
   *
   * And they have to be this map's own. The window around the map is a
   * `.panel` as well, so an unscoped test found it above every tap on the map,
   * counted the tap as inside, and nothing ever closed.
   */
  function onRootPointerDown(event: PointerEvent) {
    const el = event.target as Element | null;
    swallowMapClick = false;
    // The key's own button opens and closes its note; a tap anywhere else puts it away.
    const key = el?.closest('.approx-key');
    const tipWasOpen = approxTipPinned && !(key && root?.contains(key));
    if (tipWasOpen) approxTipPinned = false;

    const control = el?.closest('.nav, .panel, .results');
    if (control && root?.contains(control)) return;

    const wasOpen = openPanel !== null || resultsOpen || tipWasOpen;
    openPanel = null;
    resultsOpen = false;
    // A tap that closes a dropdown is spent closing it. Left alone, its click
    // went on to the map and opened "This spot" for wherever it happened to land.
    swallowMapClick = wasOpen && Boolean(el && mapEl?.contains(el));
  }

  /**
   * Runs in the capture phase on the map's root, so it sees the click before
   * Leaflet does. Every press resets the flag, so a press that turned into a
   * drag and made no click cannot eat the next real tap.
   */
  function onClickCapture(event: MouseEvent) {
    if (!swallowMapClick) return;
    swallowMapClick = false;
    event.stopPropagation();
    event.preventDefault();
  }

  async function chooseBasemap(kind: string) {
    await atlas?.setBasemap(kind);
    // The picker is one choice out of several, so it closes on choosing. The
    // layers list does not: several switches usually get changed in one visit.
    openPanel = null;
  }

  function onMapOpacity(event: Event) {
    mapOpacity = Number((event.currentTarget as HTMLInputElement).value);
    atlas?.setBasemapOpacity(mapOpacity / 100);
  }

  function onLayerOpacity(event: Event) {
    layerOpacity = Number((event.currentTarget as HTMLInputElement).value);
    atlas?.setLayerOpacity(layerOpacity / 100);
  }

  function onTextOpacity(event: Event) {
    textOpacity = Number((event.currentTarget as HTMLInputElement).value);
    atlas?.setBasemapTextOpacity(textOpacity / 100);
  }

  function onBordersOpacity(event: Event) {
    bordersOpacity = Number((event.currentTarget as HTMLInputElement).value);
    atlas?.setBordersOpacity(bordersOpacity / 100);
  }

  function onOverlayText(ov: any, event: Event) {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    atlas?.host?.setTextOpacity(ov.id, value / 100);
    overlays = atlas?.overlays ?? [];
  }

  /**
   * An overlay's own routes, split into the groups the sub-list draws.
   *
   * Asked of any overlay rather than of the journeys one by name: an overlay
   * that carries a list of named, individually toggleable things gets the
   * sub-list, and one that does not gets nothing. The same reasoning as
   * `textFollowsOpacity` — the panel reads what an overlay offers rather than
   * knowing which overlay it is talking to.
   *
   * Grouped by testament, old before new, because seventeen journeys in one
   * flat list is a list you scroll rather than read. The order inside each
   * group is left exactly as it arrives: `buildDerived` already sorted them,
   * and re-sorting here would quietly disagree with the drawing order.
   */
  function routeGroups(ov: any): { label: string; routes: any[] }[] {
    if (!Array.isArray(ov?.routes) || typeof ov.toggleRoute !== 'function') return [];
    const old = ov.routes.filter((r: any) => r.testament !== 'new');
    const knew = ov.routes.filter((r: any) => r.testament === 'new');
    return [
      { label: 'Old Testament', routes: old },
      { label: 'New Testament', routes: knew },
    ].filter((g) => g.routes.length > 0);
  }

  function toggleRoute(ov: any, id: string) {
    ov.toggleRoute(id);
    // `selected` is a plain array on a class the compiler knows nothing about,
    // so the list is re-read rather than trusted to invalidate itself. The
    // overlay's own `onRoutesChanged` does this too; doing it here as well
    // keeps the switch honest if that hook is ever unwired.
    overlays = atlas?.overlays ?? [];
  }

  /**
   * Every journey on, or every journey off.
   *
   * Seventeen taps to see one route alone is not a control, so the pair exists
   * to make "just this one" two taps: None, then the one wanted. Turning them
   * all off leaves the layer enabled and empty rather than switching it off —
   * the difference matters, because the reader can then turn one back on
   * without going up a level.
   */
  function setAllRoutes(ov: any, on: boolean) {
    // One call rather than a loop of toggles: each toggle redraws every shown
    // journey, so seventeen of them would rebuild the layer seventeen times.
    ov.setRoutes(on ? ov.routes.map((r: any) => r.id) : []);
    overlays = atlas?.overlays ?? [];
  }

  async function toggleOverlay(ov: any) {
    statusText = 'drawing…';
    statusBusy = true;
    await atlas?.setOverlayEnabled(ov.id, !ov.enabled);
    statusText = 'ready';
    statusBusy = false;
    overlays = atlas?.overlays ?? [];
    timelineOn = Boolean(atlas?.timeline?.enabled);
    era = atlas?.timeline?.era ?? null;
    eraIndex = atlas?.timeline?.index ?? 0;
  }

  async function toggleAgeing() {
    if (!atlas?.timeline) return;
    atlas.timeline.showAgeing = !atlas.timeline.showAgeing;
    ageing = atlas.timeline.showAgeing;
    await atlas.timeline.draw();
  }

  // ---------------------------------------------------------------- search

  async function openSearch() {
    searchOpen = !searchOpen;
    if (searchOpen) {
      await tick();
      root?.querySelector<HTMLInputElement>('.search-inner input')?.focus();
    } else {
      cancelSearch();
      resultsOpen = false;
    }
  }

  // Moved on by every search and by anything that puts the results away, so a
  // search still waiting (on its debounce or on the place index) can't land
  // late: it reopened the list after ✕, or put an older word's places up.
  let searchTicket = 0;

  function cancelSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = null;
    searchTicket++;
  }

  function onSearchInput() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 180);
  }

  async function runSearch() {
    const ticket = ++searchTicket;
    const raw = searchText.trim();
    if (raw.length < 2) { resultsOpen = false; return; }

    const hits = scripture?.search(raw, 12) ?? [];
    let places: typeof modernHits;
    try {
      places = await searchPlaces(raw, 40);
    } catch {
      places = [];
    }
    if (ticket !== searchTicket || !searchOpen) return;
    scriptureHits = hits;
    modernHits = places;
    resultsOpen = true;
  }

  function clearSearch() {
    cancelSearch();
    searchText = '';
    scriptureHits = [];
    modernHits = [];
    resultsOpen = false;
  }

  function pickScripture(entry: any) {
    void atlas?.goToScripture(entry, { book: get(navigationStore).book });
    cancelSearch();
    resultsOpen = false;
  }

  function pickModern(place: any) {
    atlas?.goToPlace(place);
    cancelSearch();
    resultsOpen = false;
  }

  function eraNote(from: number | null, to: number | null): string {
    if (from == null && to == null) return '';
    const year = (y: number) => (y < 0 ? `${Math.abs(y)} BC` : `AD ${y}`);
    if (from != null && to != null) return `${year(from)} – ${year(to)}`;
    return year((from ?? to) as number);
  }

  // -------------------------------------------------------------- timeline

  function eraYear(y: number): string {
    return y < 0 ? `${Math.abs(y)} BC` : `AD ${y}`;
  }

  async function setEra(i: number) {
    eraIndex = Math.max(0, Math.min(eras.length - 1, i));
    await atlas?.setEra(eraIndex);
    era = atlas?.timeline?.era ?? era;
  }

  /** The era nearest a point on the rail. The rail is eased, so this is not
   *  a matter of slicing it into equal parts. */
  function nearestEra(track: HTMLElement, clientX: number): number {
    const rect = track.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    let best = 0;
    let bestGap = Infinity;
    for (let i = 0; i < eras.length; i++) {
      const gap = Math.abs((atlas?.eraPosition(eras[i]) ?? i / eras.length) - frac);
      if (gap < bestGap) { bestGap = gap; best = i; }
    }
    return best;
  }

  let scrubbing = false;

  function onTrackDown(event: PointerEvent) {
    const track = event.currentTarget as HTMLElement;
    scrubbing = true;
    track.setPointerCapture(event.pointerId);
    setEra(nearestEra(track, event.clientX));
  }

  function onTrackMove(event: PointerEvent) {
    if (!scrubbing) return;
    setEra(nearestEra(event.currentTarget as HTMLElement, event.clientX));
  }

  function onTrackUp() {
    scrubbing = false;
  }

  function onTrackKey(event: KeyboardEvent) {
    if (event.key === 'ArrowLeft') { event.preventDefault(); setEra(eraIndex - 1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); setEra(eraIndex + 1); }
  }

  /** Run the sweep from here to the present, a beat under two seconds an era. */
  function togglePlay() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      return;
    }
    if (eraIndex >= eras.length - 1) setEra(0);
    playTimer = setInterval(() => {
      if (eraIndex >= eras.length - 1) {
        if (playTimer) clearInterval(playTimer);
        playTimer = null;
        return;
      }
      setEra(eraIndex + 1);
    }, 1700);
  }

  // Turning the eras off hides the bar and its pause button, so the sweep stops
  // with it: it kept stepping unseen and came back on a later era, still going.
  $: if (!timelineOn && playTimer) {
    clearInterval(playTimer);
    playTimer = null;
  }

  // -------------------------------------------------------------- era card

  /** Open the card and frame the era; a second press closes it. */
  async function toggleEraCard() {
    if (eraCardOpen) { eraCardOpen = false; return; }
    eraCardOpen = true;
    refreshEraCard();
    // Framed once the card has been measured, so the era lands beside it and
    // not underneath it.
    await tick();
    requestAnimationFrame(() => requestAnimationFrame(() => atlas?.frameEra()));
    if (timelineEvents === null) {
      // Headline and main events only: the detail tier would bury the card
      // (the Galilean ministry alone has fifty).
      timelineEvents = (await timelineInstalled())
        ? (await loadTimeline()).events.filter((ev) => (ev.tier ?? 3) <= 2)
        : [];
      eraEvents = eventsIn(era);
    }
  }

  /** Single out a land and fly to it; a second press lets it go. */
  function focusLand(land: { name: string; bounds: any }) {
    if (focusedLand === land.name) {
      showWholeEra();
      return;
    }
    focusedLand = land.name;
    atlas?.focusLand(land);
  }

  function showWholeEra() {
    focusedLand = null;
    atlas?.clearLandFocus();
    atlas?.frameEra();
  }

  /** The era's lands and towns, read off what the map has just drawn. */
  function refreshEraCard() {
    const tl = atlas?.timeline;
    if (!tl?.era) return;
    const seen = new Set<string>();
    eraLands = tl.lands.filter((l: any) => !seen.has(l.name) && seen.add(l.name));
    eraTowns = (tl.places ?? [])
      .filter((p: any) => p.era_id === tl.era.id)
      .sort((a: any, b: any) => b.verses - a.verses);
    eraEvents = eventsIn(tl.era);
  }

  /** Timeline events that fall inside the era's years, oldest first. */
  function eventsIn(e: any): TimelineItem[] {
    if (!e || !timelineEvents) return [];
    return timelineEvents.filter((ev) => ev.year_start <= e.year_end && ev.year_end >= e.year_start);
  }

  function parseBooks(raw: string | null | undefined): string[] {
    try {
      const list = JSON.parse(raw ?? '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function goToEvent(ev: TimelineItem) {
    if (!ev.first) return;
    const current = get(navigationStore);
    navigationStore.pushHistory(current, 'map');
    const at = landingIn(current.translation, ev.first);
    navigationStore.navigateToVerse(current.translation, ev.first.book, at.chapter, at.verse);
  }

  // ------------------------------------------------------ the tapped panel

  function versesByBook(verses: [string, string][]) {
    return groupByBook(verses);
  }

  /** `defaultOpen` is the first group, which starts open without being recorded. */
  function toggleBook(group: any, defaultOpen = false) {
    const current = openBooks[group.book] ?? defaultOpen;
    const next = !current;
    openBooks = { ...openBooks, [group.book]: next };
    if (next) loadBookText(group);
  }

  /**
   * The verse behind every reference in one book, in whatever translation the
   * reader is on.
   *
   * A book at a time, as each group is opened: Jerusalem is named in 955 verses,
   * and fetching all of them to draw a panel nobody has scrolled yet would cost
   * far more than the panel is worth.
   */
  async function loadBookText(group: any) {
    const translation = get(navigationStore).translation;
    previewTranslation = translation;
    const loaded = await Promise.all(
      (group.refs ?? []).map(async (ref: any) => {
        if (versePreviews[ref.osis] !== undefined) {
          return [ref.osis, versePreviews[ref.osis]] as const;
        }
        const [book, chapter, verse] = ref.osis.split('.');
        const text = await verseAtEnglishRef(translation, bookName(book), Number(chapter), Number(verse) || 1);
        return [ref.osis, text] as const;
      }),
    );
    versePreviews = { ...versePreviews, ...Object.fromEntries(loaded) };
  }

  /**
   * The place's own name, marked wherever it appears in the verse.
   *
   * Same rule the encyclopedia uses: a separator in the name matches any
   * separator or none, so Beth-shemesh, Beth Shemesh and Bethshemesh are one
   * name across translations that punctuate it differently.
   */
  $: highlightRe = (() => {
    // A measured pair marks both names, since each verse listed names both.
    const raws: string[] =
      info?.kind === 'place' ? [String(info.place?.n ?? '')]
      : info?.kind === 'measure' ? [String(info.from?.n ?? ''), String(info.to?.n ?? '')]
      : [];
    const patterns = raws
      .map((raw) => raw.replace(/\([^)]*\)/g, '').trim())
      .filter((bare) => bare.length >= 2)
      .map((bare) => bare
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/[\s\-‐-―']+/g, "[\\s\\-‐-―']*"));
    if (!patterns.length) return null;
    return new RegExp(`(${patterns.join('|')})`, 'gi');
  })();

  /** Stored verse text carries markup a preview row must not show raw. */
  function versePreview(osis: string): string {
    const text = versePreviews[osis];
    if (!text) return '';
    return renderVersePreviewHtml(text, { highlight: highlightRe, maxLength: 150 });
  }

  /**
   * Take the reader to this verse.
   *
   * The map is a docked window, so it stays open beside the passage — that is
   * the point of reading with it. The crumb is what makes the trip returnable:
   * the navbar's back arrow puts the reader back where it was standing, with
   * the map still open on the same place.
   */
  function goToVerse(book: string, osis: string) {
    const [, chapterText, verseText] = osis.split('.');
    const chapter = Number(chapterText);
    if (!chapter) return;
    const verse = Number(verseText) || 1;

    const current = get(navigationStore);
    navigationStore.pushHistory(current, 'map');
    const at = landingIn(current.translation, { book: bookName(book), chapter, verse });
    navigationStore.navigateToVerse(current.translation, bookName(book), at.chapter, at.verse);
  }

  // -------------------------------------------------------------- how far

  /** Which end the map is waiting for; null when not measuring. */
  let measureStep: 'from' | 'to' | null = null;
  let measureFromName = '';

  /**
   * The rough figures behind the card, kept together so they are one edit.
   * Ancient roads wound round hills and wadis, so the straight line is
   * stretched by ROAD_FACTOR before it becomes days. A day's travel is in
   * miles, the unit the sources give it in; HOURS_A_DAY turns a short trip
   * into hours instead of "under a day".
   */
  const ROAD_FACTOR = 1.3;
  const HOURS_A_DAY = 8;
  const KM_PER_MILE = 1.609344;
  const TRAVEL = [
    { label: 'On foot', milesPerDay: 20 },
    { label: 'Donkey caravan', milesPerDay: 15 },
    { label: 'On horseback', milesPerDay: 35 },
  ];

  function travelTime(roadKm: number, milesPerDay: number): string {
    const days = roadKm / KM_PER_MILE / milesPerDay;
    if (days < 0.9) {
      const hours = Math.max(1, Math.round(days * HOURS_A_DAY));
      return `about ${hours} hour${hours === 1 ? '' : 's'}`;
    }
    const n = Math.max(1, Math.round(days));
    return `about ${n.toLocaleString()} day${n === 1 ? '' : 's'}`;
  }

  function toggleMeasure() {
    if (measureStep) return endMeasure();
    openPanel = null;
    searchOpen = false;
    cancelSearch();
    resultsOpen = false;
    info = null;
    atlas?.startMeasure();
  }

  function endMeasure() {
    measureStep = null;
    atlas?.cancelMeasure();
    if (info?.kind === 'measure') info = null;
  }

  function onMeasure(state: any) {
    if (state.step === 'from') {
      measureStep = 'from';
      measureFromName = '';
    } else if (state.step === 'to') {
      measureStep = 'to';
      measureFromName = state.from.n;
    } else {
      measureStep = null;
      showMeasure(state.from, state.to, state.km);
    }
  }

  /** The verses that name both ends — the same pair list a place carries. */
  function sharedVerses(a: any, b: any): [string, string][] {
    const inB = new Set((b.v ?? []).map((ref: [string, string]) => ref[1]));
    return (a.v ?? []).filter((ref: [string, string]) => inB.has(ref[1]));
  }

  function showMeasure(from: any, to: any, km: number) {
    const verses = sharedVerses(from, to);
    info = { kind: 'measure', from, to, km, verses };
    openBooks = {};
    versePreviews = {};
    const first = versesByBook(verses)[0];
    if (first) loadBookText(first);
  }

  function swapMeasure() {
    if (info?.kind === 'measure') info = { ...info, from: info.to, to: info.from };
  }

  function closeInfo() {
    if (info?.kind === 'measure') atlas?.cancelMeasure();
    info = null;
    atlas?.clearSelection();
  }

  function openPhoto(photo: any, title: string) {
    // Never a jump out to Wikimedia: the picture opens in the app's own viewer
    // and the credit is a link in the caption, to be tapped on purpose.
    viewing = { ...photo, title };
  }
</script>

<svelte:window
  on:pointerdown={onRootPointerDown}
  on:keydown={(e) => { if (e.key === 'Escape') approxTipPinned = false; }}
/>

<div class="atlas" style={gripStyle} bind:this={root}>
  {#if missing}
    <div class="gate">
      <GetPacksCard
        packs={['atlas-map']}
        title="The Historical Map isn’t installed yet"
        note="The drawn map, the sixteen eras and every place Scripture names. Works with no connection once it’s there."
      />
    </div>
  {:else if error}
    <div class="gate">
      <div class="gate-card">
        <div class="gate-title">The map failed to open</div>
        <p>{error}</p>
      </div>
    </div>
  {/if}

  <div class="nav" use:dragScroll>
    <div class="nav-group">
      <button
        class="btn"
        class:on={openPanel === 'basemap'}
        aria-haspopup="true"
        aria-expanded={openPanel === 'basemap'}
        on:click={() => togglePanel('basemap')}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="1 6 8 3 16 6 23 3 23 18 16 21 8 18 1 21"/><line x1="8" y1="3" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="21"/></svg>
        <span class="btn-label">{basemapKind === 'parchment' ? 'Parchment' : TILE_BASEMAPS[basemapKind]?.label}</span>
      </button>
    </div>

    <!-- Opacity earns a permanent place: it's the control you reach for while
         comparing the modern world against a historical overlay, so burying it
         in a panel makes the comparison a chore. -->
    <div class="nav-fade">
      <label for="atlas-map-opacity">Map</label>
      <input
        id="atlas-map-opacity"
        type="range"
        min="0"
        max="100"
        value={mapOpacity}
        aria-label="Basemap opacity"
        on:input={onMapOpacity}
      />
      <span class="val">{mapOpacity}%</span>
    </div>

    <div class="nav-sep"></div>

    <div class="nav-group search-area">
      <button class="btn btn-icon" class:on={searchOpen} aria-label="Search places" on:click={openSearch}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      </button>
      <div class="search-expander" class:open={searchOpen}>
        <div class="search-inner" class:focused={searchFocused}>
          <input
            type="text"
            placeholder="Search a place…"
            autocomplete="off"
            spellcheck="false"
            bind:value={searchText}
            on:input={onSearchInput}
            on:focus={() => (searchFocused = true)}
            on:blur={() => (searchFocused = false)}
          />
          <button class="search-clear" aria-label="Clear" on:click={clearSearch}>✕</button>
        </div>
      </div>
    </div>

    <div class="nav-group">
      <button
        class="btn btn-icon measure-btn"
        class:on={measureStep !== null}
        aria-label="How far between two places"
        title="How far between two places"
        on:click={toggleMeasure}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2M11.5 9.5l2-2M8.5 6.5l2-2M17.5 15.5l2-2"/></svg>
      </button>
    </div>

    <div class="nav-spacer"></div>

    <div class="nav-group">
      <button
        class="btn"
        class:on={openPanel === 'layers'}
        aria-haspopup="true"
        aria-expanded={openPanel === 'layers'}
        on:click={() => togglePanel('layers')}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/><polygon points="12 2 2 7 12 12 22 7"/></svg>
        <span class="btn-label">Layers</span>
      </button>

      <!-- The overlay's fade lives with the control that turns it on, so the
           thing you just enabled and the dial that tunes it sit together. -->
      {#if anyOverlayOn}
        <div class="nav-fade">
          <label for="atlas-layer-opacity">Layer</label>
          <input
            id="atlas-layer-opacity"
            type="range"
            min="0"
            max="100"
            value={layerOpacity}
            aria-label="Overlay opacity"
            on:input={onLayerOpacity}
          />
          <span class="val">{layerOpacity}%</span>
        </div>
      {/if}

      <button class="btn" title="Zoom out to the whole world" on:click={() => atlas?.wholeWorld()}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18"/></svg>
        <span class="btn-label">Whole world</span>
      </button>

      <button
        class="btn btn-icon"
        class:on={openPanel === 'credit'}
        aria-label="Map sources"
        title="Map sources"
        aria-haspopup="true"
        aria-expanded={openPanel === 'credit'}
        on:click={() => togglePanel('credit')}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16.5"/><circle cx="12" cy="7.8" r=".9" fill="currentColor"/></svg>
      </button>
    </div>
  </div>

  {#if openPanel === 'basemap'}
    <!-- Five choices and two dials. Headings, swatches, a note on every row and
         a paragraph under them made this cover most of the map it was choosing
         for, so it says each thing once and says it small. -->
    <div class="panel panel-left styles-panel">
      <!-- A tick, not a switch. Picking a basemap is one choice out of several;
           a switch would say each style could be on or off independently.
           The close-up warning is worth knowing before someone concludes the
           map is broken, but as a tooltip rather than a paragraph. -->
      <button
        class="opt"
        class:on={basemapKind === 'parchment'}
        title="Drawn from world-scale data, so it thins out below about 5 km. For local streets, lakes and creeks, use Topographic or Satellite."
        on:click={() => chooseBasemap('parchment')}
      >
        Parchment<span class="tickmark">✓</span>
      </button>
      <div class="styles-divider" title="These styles need an internet connection">Online</div>
      {#each Object.entries(TILE_BASEMAPS) as [key, style]}
        <button class="opt" class:on={basemapKind === key} on:click={() => chooseBasemap(key)}>
          {style.label}<span class="tickmark">✓</span>
        </button>
      {/each}

      <div class="styles-fades">
        <!-- The basemap's own fade lives in the navbar; what's left to tune here
             is how loud its lettering is over whatever sits on top. -->
        <div class="row">
          <label for="atlas-text-opacity">Names</label>
          <input
            id="atlas-text-opacity"
            type="range"
            min="0"
            max="100"
            value={textOpacity}
            on:input={onTextOpacity}
          />
          <span class="val">{textOpacity}%</span>
        </div>

        <!-- Its own dial, so the parchment can be faded to nothing under an
             ancient overlay and today's borders still show where things are. -->
        <div class="row">
          <label for="atlas-borders-opacity">Borders</label>
          <input
            id="atlas-borders-opacity"
            type="range"
            min="0"
            max="100"
            value={bordersOpacity}
            on:input={onBordersOpacity}
          />
          <span class="val">{bordersOpacity}%</span>
        </div>
      </div>
    </div>
  {/if}

  {#if openPanel === 'layers'}
    <div class="panel panel-right">
      <h4>Map</h4>
      <button
        class="opt"
        class:on={showLabels}
        aria-pressed={showLabels}
        on:click={() => { showLabels = !showLabels; atlas?.setShowLabels(showLabels); }}
      >
        <span class="swatch" style="background:#8a7a5c"></span>Place names<span class="switch"></span>
      </button>
      <button
        class="opt"
        class:on={showBiblical}
        aria-pressed={showBiblical}
        on:click={() => { showBiblical = !showBiblical; atlas?.setShowBiblical(showBiblical); }}
      >
        <span class="swatch" style="background:#8c4a3f"></span>Biblical places<span class="switch"></span>
      </button>
      <button
        class="opt"
        class:on={showEveryPlace}
        aria-pressed={showEveryPlace}
        on:click={() => { showEveryPlace = !showEveryPlace; atlas?.setShowEveryPlace(showEveryPlace); }}
      >
        <span class="swatch" style="background:#6b5a3e"></span>Show every place<span class="switch"></span>
      </button>

      <h4>Overlays</h4>
      {#each overlays as ov}
        <button
          class="opt"
          class:on={ov.enabled}
          aria-pressed={ov.enabled}
          on:click={() => toggleOverlay(ov)}
        >
          <span class="swatch" style="background:{ov.colour}"></span>{ov.title}<span class="switch"></span>
        </button>
        <!-- An overlay whose one dial already governs its lettering says so, and
             gets no second slider — two controls over one value would disagree
             the moment either moved. -->
        {#if ov.enabled && !ov.textFollowsOpacity}
          <div class="row">
            <label for="atlas-text-{ov.id}">Text</label>
            <input
              id="atlas-text-{ov.id}"
              type="range"
              min="0"
              max="100"
              value={Math.round((ov.textOpacity ?? 1) * 100)}
              on:input={(e) => onOverlayText(ov, e)}
            />
            <span class="val">{Math.round((ov.textOpacity ?? 1) * 100)}%</span>
          </div>
        {/if}
        <!-- An overlay that draws several named things lists them, so a reader
             can follow one route without the other sixteen crossing it. Only
             while the layer is on: rows that change nothing visible are rows
             that look broken. -->
        {#if ov.enabled}
          {@const groups = routeGroups(ov)}
          {#if groups.length}
            <div class="sublist">
              <div class="sub-actions">
                <button class="sub-action" on:click={() => setAllRoutes(ov, true)}>All</button>
                <button class="sub-action" on:click={() => setAllRoutes(ov, false)}>None</button>
              </div>
              {#each groups as group}
                <div class="sub-divider">{group.label}</div>
                {#each group.routes as route}
                  <button
                    class="opt sub-opt"
                    class:on={ov.selected.includes(route.id)}
                    aria-pressed={ov.selected.includes(route.id)}
                    title={route.traveler ? `${route.traveler} · ${route.dates}` : route.dates}
                    on:click={() => toggleRoute(ov, route.id)}
                  >
                    <span class="swatch" style="background:{route.colour}"></span>
                    <span class="sub-name">{route.name}</span>
                    <span class="switch"></span>
                  </button>
                {/each}
              {/each}
            </div>
          {/if}
        {/if}
      {/each}

      {#if timelineOn && atlas?.timeline}
        <button
          class="opt"
          class:on={ageing}
          aria-pressed={ageing}
          on:click={toggleAgeing}
        >
          <span class="swatch" style="background:#6b4f2a"></span>Age the map<span class="switch"></span>
        </button>
      {/if}
    </div>
  {/if}

  {#if openPanel === 'credit'}
    <div class="panel panel-right credit-panel">
      {#each sources as s}
        <div class="credit-item">
          <div class="credit-src">
            {#if s.url}<a href={s.url} target="_blank" rel="noopener">{s.name}</a>{:else}{s.name}{/if}
          </div>
          <div class="credit-terms" class:credit-free={s.free}>{s.terms}</div>
        </div>
      {/each}
    </div>
  {/if}

  {#if resultsOpen}
    <div class="results">
      {#if !scriptureHits.length && !modernHits.length}
        <div class="res-empty">Nothing found for “{searchText.trim()}”.</div>
      {:else}
        {#if scriptureHits.length}
          <div class="res-head">In Scripture</div>
          {#each scriptureHits as e}
            <button class="res" on:click={() => pickScripture(e)}>
              <div class="n">
                {e.name}{#if e.kind === 'ancient'}<span class="kindtag">ancient name</span>{/if}
              </div>
              <div class="m">
                {#if e.kind === 'biblical'}
                  {[e.verses ? `${e.verses} verse${e.verses === 1 ? '' : 's'}` : null, e.modern ? `now ${e.modern}` : null].filter(Boolean).join(' · ')}
                {:else}
                  {[e.type, eraNote(e.from, e.to)].filter(Boolean).join(' · ')}
                {/if}
              </div>
            </button>
          {/each}
        {/if}
        {#if modernHits.length}
          {#if scriptureHits.length}<div class="res-head">On the modern map</div>{/if}
          {#each modernHits as p}
            <button class="res" on:click={() => pickModern(p)}>
              <div class="n">{p.name}</div>
              <div class="m">
                {[p.admin1, p.country, p.population ? `${p.population.toLocaleString()} people` : null].filter(Boolean).join(' · ')}
              </div>
            </button>
          {/each}
        {/if}
      {/if}
    </div>
  {/if}

  <div
    class="map-area"
    class:above-timeline={timelineOn && era}
    bind:clientWidth={mapW}
    bind:clientHeight={mapH}
  >
    <div class="map" bind:this={mapEl}></div>

    <!-- The era, in full. Inside the map area so it stacks over the map's own
         panes — the hover card it replaces sat in the era bar, beneath them, and
         only showed through while the map was mid-flight. -->
    {#if cardShown}
      <section
        class="era-card"
        class:sheet={compact}
        aria-label="About this era"
        bind:clientWidth={cardW}
        bind:clientHeight={cardH}
        transition:fly={{ y: compact ? 260 : 60, duration: 220 }}
      >
        <CloseX class="info-close" on:click={() => (eraCardOpen = false)} />
        <div class="era-body">
          <div class="info-name">{era.title}</div>
          {#if era.subtitle}<div class="info-sub">{era.subtitle}</div>{/if}
          <div class="tl-years era-years">
            <span class="tl-dot {era.confidence}"></span>{eraYear(era.year_start)} – {eraYear(era.year_end)}
          </div>
          {#if era.blurb}<p class="era-blurb">{era.blurb}</p>{/if}
          {#if era.dating_note}<div class="tl-note">{era.dating_note}</div>{/if}
          <span class="tl-tag {era.confidence}">
            {era.confidence === 'attested' ? 'Surveyed borders' : 'Approximate · lands named in Scripture'}
          </span>
          {#if eraIndex === firstSurveyed}
            <div class="tl-seam">
              From here the borders are known. Everything earlier shows the lands
              its books name, drawn as approximate — nobody knows where Assyria’s
              frontier ran.
            </div>
          {/if}
          <button class="era-frame" on:click={showWholeEra}>Show the whole era</button>

          {#if eraBooks.length}
            <div class="info-h">Books</div>
            <div class="era-chips">
              {#each eraBooks as book}
                <button
                  class="era-chip"
                  style="border-left-color:{getBookColor(bookName(book))}"
                  on:click={() => goToVerse(book, `${book}.1.1`)}
                >{bookName(book)}</button>
              {/each}
            </div>
          {/if}

          {#if eraLands.length}
            <div class="info-h">Lands on the map</div>
            <div class="era-chips">
              {#each eraLands as land}
                <button
                  class="era-chip"
                  class:on={focusedLand === land.name}
                  aria-pressed={focusedLand === land.name}
                  on:click={() => focusLand(land)}
                >
                  <span class="era-swatch" style="background:{eraColour(land.name)}"></span>{land.name}
                </button>
              {/each}
            </div>
          {/if}

          {#if eraTowns.length}
            <div class="info-h">Key places</div>
            {#each showAllTowns ? eraTowns : eraTowns.slice(0, TOWNS_SHOWN) as town}
              <button class="era-row" on:click={() => atlas?.showTown(town, { open: !compact })}>
                <span class="era-row-name">{town.name}</span>
                <span class="era-row-meta">{town.verses} verse{town.verses === 1 ? '' : 's'}</span>
              </button>
            {/each}
            {#if eraTowns.length > TOWNS_SHOWN}
              <button class="era-more" on:click={() => (showAllTowns = !showAllTowns)}>
                {showAllTowns ? 'Show fewer' : `Show all ${eraTowns.length}`}
              </button>
            {/if}
          {/if}

          {#if eraEvents.length}
            <div class="info-h">Events</div>
            {#each eraEvents as ev}
              <button class="era-row" disabled={!ev.first} on:click={() => goToEvent(ev)}>
                <span class="era-row-name">{ev.title}</span>
                <span class="era-row-meta">{formatItemSpan(ev)}</span>
              </button>
            {/each}
          {/if}
        </div>
      </section>
    {/if}

    <!-- Only while an era is showing lands rather than borders. Quiet on
         purpose: findable if you wonder what the soft shapes are, invisible if
         you don't. The era card says the same, so the key steps aside for it.
         Its note rises on hover, or on a tap where there is no hover. A bare
         title showed a question-mark cursor and nothing on a phone, which read
         as the app not knowing rather than history not recording. -->
    {#if approximate && !cardShown}
      <div class="approx-key" class:pinned={approxTipPinned} style="--map-w:{mapW}px;--map-h:{mapH}px">
        <button
          class="key-btn"
          aria-expanded={approxTipPinned}
          on:click={() => (approxTipPinned = !approxTipPinned)}
        >
          <span class="key-band"></span>Approximate locations
        </button>
        <div class="approx-tip" role="tooltip">
          <div class="tip-card">
            <div class="tip-h">Why no borders?</div>
            <p class="tip-body">
              Nobody recorded where the frontiers ran this far back, so the map
              doesn’t invent them. Each colored shape is a land this era’s books
              name, placed where historians put it. Its edges are a best guess,
              not a border.
            </p>
            {#if firstSurveyed > 0 && eras[firstSurveyed]}
              <div class="tl-seam">
                Surveyed borders begin with {eras[firstSurveyed].title},
                {eraYear(eras[firstSurveyed].year_start)}.
              </div>
            {/if}
            <button class="era-frame" on:click={() => { approxTipPinned = false; toggleEraCard(); }}>
              More about this era
            </button>
          </div>
        </div>
      </div>
    {/if}

    <div class="status" class:idle={!statusBusy}>
      <span class="dot"></span><span>{loading ? 'opening the map…' : statusText}</span>
    </div>

    {#if measureStep}
      <div class="measure-prompt" role="status">
        <span>
          {#if measureStep === 'from'}
            Tap where to start
          {:else}
            From <b>{measureFromName}</b> &middot; tap where to go
          {/if}
        </span>
        <CloseX edge label="Stop measuring" on:click={endMeasure} />
      </div>
    {/if}

    {#if info}
      <aside class="info" aria-live="polite" bind:clientWidth={infoW}>
        <CloseX class="info-close" on:click={closeInfo} />
        <div class="info-body">
          {#if info.kind === 'measure'}
            {@const roadKm = info.km * ROAD_FACTOR}
            <div class="info-name">{info.from.n} <span class="mx-arrow"><ArrowRight size="1em" weight="bold" class="ph-inline" /></span> {info.to.n}</div>
            <div class="info-sub">How far, and how long it took</div>

            <div class="mx">
              <div class="mx-row">
                <span>As the crow flies</span><b>{distance(info.km, units)}</b>
              </div>
              <div class="mx-row">
                <span>By road, roughly</span><b>about {distance(roadKm, units)}</b>
              </div>
            </div>

            <div class="info-h">Travel time</div>
            <div class="mx">
              {#each TRAVEL as way}
                <div class="mx-row">
                  <span>{way.label}</span><b>{travelTime(roadKm, way.milesPerDay)}</b>
                </div>
              {/each}
              <div class="mx-note">
                At about {units === 'metric' ? `${Math.round(TRAVEL[0].milesPerDay * KM_PER_MILE)} km` : `${TRAVEL[0].milesPerDay} miles`}
                a day on foot, the usual day's journey. Rough figures: terrain, weather
                and the Sabbath all changed a real trip.
              </div>
            </div>

            <div class="mx-actions">
              <button class="mx-btn" on:click={swapMeasure}>⇄ Swap</button>
              <button class="mx-btn" on:click={() => { info = null; atlas?.startMeasure(); }}>Measure again</button>
            </div>

            {#if !info.verses.length}
              <div class="info-h">Verses naming both</div>
              <div class="mx-note">No verse names both places.</div>
            {/if}
          {:else if info.kind === 'place'}
            <div class="info-name">{info.place.n}</div>
            <div class="info-sub">
              <!-- A journey stop's references are the place's, not the journey's:
                   the gazetteer records where a place is named and cannot say
                   which mentions belong to this trip. "955 references" under a
                   journey heading would imply otherwise. -->
              {#if info.journey}
                Where Scripture names this place &middot; {info.verses.length}
              {:else}
                {info.verses.length} reference{info.verses.length === 1 ? '' : 's'} in Scripture
              {/if}
            </div>

            <!-- Several journeys pass through this place and the reader tapped
                 the place rather than one of them, so the panel asks which he
                 means. It used to guess — at Kadesh-barnea always the Twelve
                 Spies — which quietly moved anyone following the Exodus onto a
                 different journey. Each choice says what the place is *to* that
                 journey, because "begins here" and "ends here" is the whole
                 difference between the two at Kadesh. -->
            {#if info.journey?.choosing}
              <div class="jx jx-pick">
                <div class="jx-pick-head">
                  {#if info.journey.visits.length > 1}
                    {info.journey.visits.length} journeys pass through here
                  {:else}
                    This journey calls here twice
                  {/if}
                </div>
                {#each info.journey.visits as v}
                  <button
                    class="jx-pick-one"
                    style="border-left-color:{v.colour}"
                    on:click={() => atlas?.openJourneyStop(v.routeId, v.i)}
                  >
                    <span class="jx-dot" style="background:{v.colour}"></span>
                    <span class="jx-pick-t">
                      <b>{v.name}</b>
                      <em>
                        <!-- A journey that both begins and ends here says both:
                             Antioch is where Paul set out and where he came
                             home, and "begins here" alone would lose the half
                             of it the reader may have come for. -->
                        {#if v.first && v.last}
                          begins and ends here &middot; stops {v.calls.join(' & ')} of {v.total}
                        {:else if v.first}
                          begins here &middot; stop 1 of {v.total}
                        {:else if v.last}
                          ends here &middot; stop {v.stop} of {v.total}
                        {:else if v.calls.length > 1}
                          passes through twice &middot; stops {v.calls.join(' & ')} of {v.total}
                        {:else}
                          passes through &middot; stop {v.stop} of {v.total}
                        {/if}
                      </em>
                    </span>
                    <span class="jx-arrow"><ArrowRight size="1em" weight="bold" class="ph-inline" /></span>
                  </button>

                  <!-- The later calls, each its own way in. The row above opens
                       the first, which is right for reading in order and wrong
                       for the reader who came for the homecoming. -->
                  {#if v.again}
                    {#each v.again as n}
                      <button
                        class="jx-pick-again"
                        on:click={() => atlas?.openJourneyStop(v.routeId, n)}
                      >
                        ↳ or its stop {n + 1}, later in the same journey
                      </button>
                    {/each}
                  {/if}
                {/each}
              </div>
            {:else if info.journey}
              <div class="jx" style="border-left-color:{info.journey.colour}">
                <div class="jx-top">
                  <span class="jx-dot" style="background:{info.journey.colour}"></span>
                  <span class="jx-name">{info.journey.name}</span>
                </div>
                <div class="jx-meta">
                  Stop {info.journey.stop} of {info.journey.total}
                  {#if info.journey.first}
                    &middot; the journey begins here
                  {:else if info.journey.last}
                    &middot; the journey ends here
                  {:else if info.journey.legKm}
                    &middot; {distance(info.journey.legKm, units)} by {info.journey.by}
                  {:else}
                    &middot; by {info.journey.by}
                  {/if}
                </div>
                {#if info.journey.note}
                  <div class="jx-note">{info.journey.note}</div>
                {/if}

                <!-- The arrows are why this block exists: a stop is a position in
                     a sequence, and the question at one is where he went next.
                     Each end keeps its slot so the pair does not shift sideways
                     when only one is there. -->
                <div class="jx-steps">
                  {#if info.journey.prev}
                    <button
                      class="jx-step"
                      title="Previous stop: {info.journey.prev.n}"
                      on:click={() => atlas?.openJourneyStop(info.journey.id, info.journey.prev.i)}
                    >
                      <span class="jx-arrow"><ArrowLeft size="1em" weight="bold" class="ph-inline" /></span>
                      <span class="jx-step-t"><em>Before</em>{info.journey.prev.n}</span>
                    </button>
                  {:else}
                    <span class="jx-step jx-step-off"><span class="jx-step-t"><em>Before</em>—</span></span>
                  {/if}
                  {#if info.journey.next}
                    <button
                      class="jx-step jx-step-r"
                      title="Next stop: {info.journey.next.n}"
                      on:click={() => atlas?.openJourneyStop(info.journey.id, info.journey.next.i)}
                    >
                      <span class="jx-step-t"><em>Next</em>{info.journey.next.n}</span>
                      <span class="jx-arrow"><ArrowRight size="1em" weight="bold" class="ph-inline" /></span>
                    </button>
                  {:else}
                    <span class="jx-step jx-step-r jx-step-off"><span class="jx-step-t"><em>Next</em>—</span></span>
                  {/if}
                </div>

                {#if info.journey.km}
                  <div class="jx-total">{approxDistance(info.journey.km, units)} in all</div>
                {/if}

                <!-- The other journeys through this place, offered rather than
                     asked about: the reader arrived here following one journey,
                     so switching him would be the same overruling the chooser
                     exists to prevent. Named with what the place is to them, so
                     the line is worth reading before it is tapped. -->
                {#if info.journey.others}
                  <div class="jx-also">
                    {#each info.journey.others as v}
                      <button
                        class="jx-also-one"
                        title="Follow {v.name} from here"
                        on:click={() => atlas?.openJourneyStop(v.routeId, v.i)}
                      >
                        <span class="jx-dot jx-dot-sm" style="background:{v.colour}"></span>
                        Also in <b>{v.name}</b>{#if v.first}, which begins here{:else if v.last}, which ends here{/if}
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
            {#if info.place.m || info.place.t}
              <div class="info-where">
                {#if info.place.m}Modern: <b>{info.place.m}</b><br />{/if}
                {info.place.t ?? ''}
              </div>
            {/if}

            {#if info.photo}
              <button
                class="info-photo"
                style="background:{(info.photo.p ?? '').split(',')[0] || '#cfc4a8'}"
                title="Open the photograph"
                on:click={() => openPhoto(info.photo, info.place.n)}
              >
                <img src={info.photo.t} alt={info.place.n} loading="lazy" />
                <span class="shot-credit">{[info.photo.a, info.photo.l].filter(Boolean).join(' · ')}</span>
              </button>
            {/if}
          {:else}
            <div class="info-name">{info.name}</div>
            <div class="info-sub">{info.subtitle}</div>
            {#if info.lines?.length}
              <div class="info-where">
                {#each info.lines as line}
                  <div>{line.label}: <b>{line.value}</b></div>
                {/each}
              </div>
            {/if}
            {#if info.nearest}
              <div class="info-h">Nearby</div>
              <button class="vb-ref" style="border-left-color:#8c4a3f" on:click={() => atlas?.openPlace(info.nearest.place)}>
                <span class="vb-ref-label" style="color:#c98b7a">{info.nearest.place.n}</span>
                <span class="vb-ref-text">
                  {distance(info.nearest.km, units)} away &middot;
                  {info.nearest.place.v.length} reference{info.nearest.place.v.length === 1 ? '' : 's'} in Scripture
                </span>
              </button>
            {/if}
          {/if}
          {#if (info.kind === 'place' || info.kind === 'measure') && info.verses.length}
            <div class="info-h">{info.kind === 'measure' ? 'Verses naming both' : 'Where it appears'}</div>
            <EnglishChip shown={previewTranslation} bar />
            {#each versesByBook(info.verses) as group, i}
              <!-- The first book opens, so the panel never lands as a wall of
                   closed rows. -->
              {@const colour = getBookColor(bookName(group.book))}
              {@const open = openBooks[group.book] ?? i === 0}
              <div class="vb-group" class:open>
                <button class="vb-header" on:click={() => toggleBook(group, i === 0)}>
                  <span class="vb-caret motion-caret" class:open style="color:{colour}"><CaretRight size="1em" weight="bold" /></span>
                  <span class="vb-name" style={inkStyle(colour)}>{bookName(group.book)}</span>
                  <span class="vb-count">({group.refs.length})</span>
                </button>
                <div class="vb-refs">
                  {#each group.refs as ref}
                    <button
                      class="vb-ref"
                      style="border-left-color:{colour}"
                      title="Read {ref.readable}"
                      on:click={() => goToVerse(group.book, ref.osis)}
                    >
                      <span class="vb-ref-label" style={inkStyle(colour)}>{ref.readable}</span>
                      {#if versePreviews[ref.osis]}
                        <span class="vb-ref-text">{@html versePreview(ref.osis)}</span>
                      {/if}
                      <CompanionLine shown={previewTranslation} book={bookName(group.book)} chapter={Number(ref.osis.split('.')[1])} verse={Number(ref.osis.split('.')[2]) || 1} englishRef maxLength={150} />
                    </button>
                  {/each}
                </div>
              </div>
            {/each}
          {/if}
        </div>
      </aside>
    {/if}
  </div>

  {#if timelineOn && era}
    <div class="timeline-bar">
      <div
        class="tl-caption"
        role="button"
        tabindex="0"
        class:on={eraCardOpen}
        title="More about this era"
        aria-expanded={eraCardOpen}
        on:click={toggleEraCard}
        on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleEraCard(); } }}
      >
        <div class="tl-title">{era.title}</div>
        <div class="tl-years">
          <span class="tl-dot {era.confidence}"></span>{eraYear(era.year_start)} – {eraYear(era.year_end)}
        </div>
      </div>

      <div class="tl-controls">
        <button class="tl-play" aria-label="Play through the eras" on:click={togglePlay}>
          {#if playTimer}<Pause size={13} weight="bold" />{:else}<Play size={13} weight="bold" />{/if}
        </button>
        <div
          class="tl-track"
          role="slider"
          tabindex="0"
          aria-label="Era"
          aria-valuemin="0"
          aria-valuemax={eras.length - 1}
          aria-valuenow={eraIndex}
          aria-valuetext={era.title}
          on:pointerdown={onTrackDown}
          on:pointermove={onTrackMove}
          on:pointerup={onTrackUp}
          on:pointercancel={onTrackUp}
          on:keydown={onTrackKey}
        >
          <div
            class="tl-rail"
            style="--split:{firstSurveyed > 0 ? (atlas?.eraPosition(eras[firstSurveyed]) ?? 0.5) * 100 : 50}%"
          ></div>
          {#each eras as e, i}
            <div class="tl-tick" class:on={i === eraIndex} style="left:{(atlas?.eraPosition(e) ?? 0) * 100}%"></div>
            <div class="tl-lab" class:on={i === eraIndex} style="left:{(atlas?.eraPosition(e) ?? 0) * 100}%">
              {eraYear(e.year_start)}
            </div>
          {/each}
          <div class="tl-knob" style="left:{(atlas?.eraPosition(era) ?? 0) * 100}%"></div>
        </div>
      </div>
    </div>
  {/if}
</div>

{#if viewing}
  <ArtViewer
    src={viewing.f}
    title={viewing.title}
    artist={viewing.a}
    license={viewing.l}
    sourceUrl={viewing.u}
    on:close={() => (viewing = null)}
  />
{/if}

<style>
  /* Chrome borrows the reader's palette so the map stops looking like a guest
     in its own app: same grays, same borders, same rose focus ring. */
  .atlas {
    --chrome: #1a1a1a;
    --chrome-2: #212121;
    --sunken: #141414;
    --line: #333;
    --line-2: #3a3a3a;
    --text: #e0e0e0;
    --dim: #8a8a8a;
    --faint: #5a5a5a;
    --focus: #fb7185;
    --parchment: #ece1c8;
    --ground: #e6d9bd;
    --nav-h: 46px;
    /* The app's display face. Body text stays on the system stack — Milonga is
       a display face and a paragraph of it is unreadable — so this is chrome
       only: the navbar, panel headings, captions and names. */
    --display: 'Milonga', cursive;
    /* Room left for the window's resize grip, set per side from the script.
       Zero until the map is known to be docked. */
    --grip-l: 0px;
    --grip-r: 0px;
    --grip-b: 0px;

    position: relative;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--chrome);
    color: var(--text);
    font: 14px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    /* The breakpoints below measure this box, not the viewport: docked, the map
       can be 380px wide inside a 1600px screen. */
    container-type: inline-size;
    overflow: hidden;
    /* Keeps every layer number in here counted against this map only. Leaflet's
       panes sit at 400 and up and the navbar at 1200; left loose, those were
       compared against the window's resize grip at 100 and drew straight over
       it, so the grip vanished the moment the map finished drawing. */
    isolation: isolate;
  }

  /* ---------------- the map's own navbar ---------------- */
  .nav {
    flex: none;
    height: var(--nav-h);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 calc(8px + var(--grip-r)) 0 calc(8px + var(--grip-l));
    background: var(--chrome);
    border-bottom: 1px solid var(--line);
    position: relative;
    z-index: 1200;
    font-family: var(--display);
    /* Narrow is answered by sliding, not by wrapping: a wrapped navbar changes
       its own height, and the map is measured from what's left. */
    overflow-x: auto;
    scrollbar-width: none;
    flex-wrap: nowrap;
    /* Bar size: scaled as one piece, like the main bar's strip. Laid out
       1/scale wide so it still spans once scaled; the margin gives back the
       height the box gained or lost. */
    width: calc(100% / var(--bar-scale, 1));
    transform: scale(var(--bar-scale, 1));
    transform-origin: 0 0;
    margin-bottom: calc(var(--nav-h) * (var(--bar-scale, 1) - 1));
  }
  .nav::-webkit-scrollbar { display: none; }
  .nav.drag-scrolling { cursor: grabbing; user-select: none; }

  .nav-group { display: flex; align-items: center; gap: 4px; flex: none; }
  .nav-sep { width: 1px; height: 22px; background: var(--line); margin: 0 3px; flex: none; }
  .nav-spacer { flex: 1; min-width: 4px; }

  .btn {
    height: 30px; min-width: 30px; padding: 0 9px; border-radius: 6px; cursor: pointer;
    background: var(--chrome-2); border: 1px solid var(--line); color: var(--text);
    font: inherit; font-size: 12.5px; display: inline-flex; align-items: center; gap: 6px;
    white-space: nowrap; flex: none;
    transition: background .12s, border-color .12s, color .12s;
  }
  .btn:hover { background: #292929; border-color: var(--line-2); }
  .btn.on { background: #2f2a2b; border-color: var(--focus); color: #fff; }
  .btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .btn :global(svg) { width: 15px; height: 15px; flex: none; }
  .btn-icon { padding: 0; justify-content: center; }

  /* Search: the reader's expander, same slide and same sunken input. */
  .search-area { display: flex; align-items: center; flex: none; }
  .search-expander {
    width: 0; overflow: hidden; flex: none;
    transition: width .25s cubic-bezier(.4, 0, .2, 1);
  }
  .search-expander.open { width: 238px; }
  .search-inner {
    display: flex; align-items: center; height: 30px; width: 230px; margin-left: 6px;
    background: var(--sunken); border: 1px solid var(--line-2); border-radius: 6px;
    transition: border-color .15s;
  }
  .search-inner.focused { border-color: var(--focus); }
  .search-inner input {
    flex: 1; min-width: 0; background: transparent; border: 0; outline: none;
    color: var(--text); font: inherit; font-size: 13px; padding: 0 9px;
  }
  .search-inner input::placeholder { color: #555; }
  .search-clear {
    background: none; border: 0; color: #666; cursor: pointer; padding: 0 8px;
    height: 100%; display: flex; align-items: center;
  }
  .search-clear:hover { color: #ccc; }

  .nav-fade { display: flex; align-items: center; gap: 7px; flex: none; }
  .nav-fade label {
    font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--faint);
  }
  .nav-fade input[type='range'] { width: 88px; accent-color: var(--focus); }
  .nav-fade .val {
    font-size: 11px; color: var(--dim); width: 32px; font-variant-numeric: tabular-nums;
  }

  /* Narrow, in the window's own width rather than the screen's. The bar keeps
     scrolling at every size; these only stop it having more to scroll than it
     needs to. */
  @container (max-width: 820px) {
    .nav-fade .val { display: none; }
  }
  @container (max-width: 700px) {
    .nav-fade label { display: none; }
    .nav-fade input[type='range'] { width: 62px; }
  }
  @container (max-width: 560px) {
    .btn-label { display: none; }
    .btn { padding: 0; min-width: 30px; justify-content: center; }
  }
  @container (max-width: 460px) {
    .nav-fade { display: none; }
    .search-expander.open { width: 180px; }
    .search-inner { width: 172px; }
  }

  /* ---------------- dropdown panels ---------------- */
  .panel {
    position: absolute; top: calc(var(--nav-h) * var(--bar-scale, 1) - 4px); background: var(--chrome-2);
    border: 1px solid var(--line-2); border-radius: 9px; padding: 8px;
    box-shadow: 0 12px 30px rgba(0, 0, 0, .5); z-index: 1300; min-width: 210px;
    max-height: 70%; overflow-y: auto;
    font-family: var(--display);
  }
  .panel-left { left: calc(8px + var(--grip-l)); }
  .panel-right { right: calc(8px + var(--grip-r)); }
  .credit-panel { width: 300px; }
  .panel h4 {
    margin: 6px 4px; font-size: 11px; letter-spacing: .1em; text-transform: uppercase;
    color: var(--faint); font-weight: 400;
  }
  .opt {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px;
    background: none; border: 0; border-radius: 6px; color: var(--text);
    font: inherit; font-size: 13px; cursor: pointer; text-align: left;
  }
  .opt:hover { background: #2b2b2b; }
  .opt.on { background: #322c2e; color: #fff; }
  /* The basemap picker keeps a tick: it is one choice out of several, not a set
     of independent switches. */
  .opt .tickmark { margin-left: auto; color: var(--focus); opacity: 0; }
  .opt.on .tickmark { opacity: 1; }

  /* A switch rather than a tick. A tick reads as "this happened"; a switch
     reads as "this is on, and you may turn it off", which is what a layer list
     is for. */
  .opt .switch {
    margin-left: auto; flex: none; position: relative;
    width: 30px; height: 17px; border-radius: 999px;
    background: #3a3a3a; border: 1px solid #4a4a4a;
    transition: background .16s ease, border-color .16s ease;
  }
  .opt .switch::after {
    content: ''; position: absolute; top: 2px; left: 2px;
    width: 11px; height: 11px; border-radius: 50%;
    background: #8a8a8a; transition: transform .16s ease, background .16s ease;
  }
  .opt.on .switch { background: #4a2f38; border-color: var(--focus); }
  .opt.on .switch::after { background: var(--focus); transform: translateX(13px); }

  .row {
    display: flex; align-items: center; gap: 9px; padding: 6px 8px; font-size: 12.5px;
    font-family: var(--display);
  }
  .row label { color: var(--dim); flex: none; width: 62px; }
  .row input[type='range'] { flex: 1; accent-color: var(--focus); }
  .row .val { width: 34px; text-align: right; color: var(--dim); font-variant-numeric: tabular-nums; }

  .swatch { width: 10px; height: 10px; border-radius: 3px; flex: none; }

  /* The per-journey list, indented under the layer it belongs to and ruled off
     on the left, so seventeen switches read as one layer's contents rather than
     as seventeen more layers. */
  .sublist {
    margin: 2px 0 6px 10px; padding-left: 8px;
    border-left: 1px solid var(--line);
  }
  .sub-divider {
    margin: 5px 4px 1px; font-size: 9.5px; letter-spacing: .1em;
    text-transform: uppercase; color: var(--faint);
  }
  .sub-divider:first-child { margin-top: 2px; }
  .opt.sub-opt { padding: 4px 6px; font-size: 12px; gap: 7px; }
  /* The name takes the room and the switch keeps its size: a long journey name
     would otherwise squeeze the switch until it stopped reading as one. */
  .sub-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .opt.sub-opt .switch { margin-left: 0; width: 26px; height: 15px; }
  .opt.sub-opt .switch::after { width: 9px; height: 9px; }
  .opt.sub-opt.on .switch::after { transform: translateX(11px); }

  .sub-actions { display: flex; gap: 6px; padding: 2px 6px 0; }
  .sub-action {
    background: none; border: 1px solid var(--line-2); border-radius: 5px;
    color: var(--dim); font: inherit; font-size: 10.5px; letter-spacing: .06em;
    text-transform: uppercase; padding: 2px 8px; cursor: pointer;
  }
  .sub-action:hover { background: #2b2b2b; color: var(--text); }

  /* The styles picker, kept small enough that the map stays in view under it. */
  .styles-panel { min-width: 0; width: 200px; padding: 4px; }
  .styles-panel .opt { padding: 4px 8px; font-size: 12.5px; line-height: 1.35; }
  .styles-divider {
    display: flex; align-items: center; gap: 6px; margin: 3px 8px 1px;
    font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--faint);
  }
  .styles-divider::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  .styles-fades { margin-top: 4px; padding-top: 3px; border-top: 1px solid var(--line); }
  .styles-panel .row { padding: 3px 8px; gap: 7px; font-size: 11.5px; }
  .styles-panel .row label { width: 46px; }
  .styles-panel .row .val { width: 30px; font-size: 11px; }

  .credit-item { padding: 7px 8px; font-size: 12px; line-height: 1.45; }
  .credit-item + .credit-item { border-top: 1px solid var(--line); }
  .credit-src { color: var(--text); }
  .credit-terms { color: var(--dim); font-size: 11px; margin-top: 2px; }
  .credit-free { color: #8fc296; }
  .credit-item a { color: var(--focus); }

  /* ---------------- search results ---------------- */
  .results {
    position: absolute; top: calc(var(--nav-h) * var(--bar-scale, 1) - 4px); left: calc(8px + var(--grip-l)); z-index: 1300;
    width: 320px; max-width: calc(100% - 16px - var(--grip-l) - var(--grip-r));
    max-height: 60%; overflow-y: auto;
    background: var(--chrome-2); border: 1px solid var(--line-2); border-radius: 9px;
    padding: 6px; box-shadow: 0 12px 30px rgba(0, 0, 0, .5);
  }
  .res {
    display: block; width: 100%; text-align: left; padding: 8px 9px; border: 0;
    background: none; border-radius: 6px; color: var(--text); font: inherit; cursor: pointer;
  }
  .res:hover { background: #2b2b2b; }
  .res .n { font-size: 13px; }
  .res .m {
    font-size: 11.5px; color: var(--dim); margin-top: 1px;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  /* What kind of thing this is — a bay reads differently from a town. */
  .kindtag {
    margin-left: 7px; font-size: 10px; color: var(--faint);
    letter-spacing: .06em; text-transform: uppercase;
  }
  /* Splits the list into Scripture's places and the modern map, so a reader can
     see which world an answer came from without reading the detail. */
  .res-head {
    padding: 7px 12px 4px; font-size: 11px; font-weight: 400;
    letter-spacing: .1em; text-transform: uppercase; color: #9c8760;
    font-family: var(--display);
  }
  .res-empty { padding: 10px; color: var(--dim); font-size: 12.5px; }

  /* ---------------- the map ---------------- */
  /* The ground behind everything. Fade both the basemap and the overlay out and
     this is what remains, so it is parchment rather than a void. */
  .map-area { position: relative; flex: 1; min-height: 0; display: flex; }
  /* Docked to the top, the grip runs along the window's bottom. With the
     timeline showing, that is the timeline's edge and not the map's. */
  .map-area.above-timeline { --grip-b: 0px; }
  .map { flex: 1; min-height: 0; background: var(--ground); }
  .map-area :global(.leaflet-container) {
    background: var(--ground);
    font-family: inherit;
    outline: none;
  }
  /* Nothing floats on the map — the navbar owns every control. */
  .map-area :global(.leaflet-control-container .leaflet-top),
  .map-area :global(.leaflet-control-container .leaflet-bottom) { display: none; }
  /* The lettering on the map — and the drawn mountains, which are the one thing
     in the label pane that can be clicked — are styled by the engine's own
     stylesheet, not here. Leaflet builds those elements itself, so a scoped rule
     in this file never reaches them, and the encyclopedia's bare map needs the
     same styling without going through this component at all. The old paper is
     the same: the map builds and styles it itself, in paper.js. */

  /* ---------------- the key, the status chip ---------------- */
  .approx-key {
    position: absolute; left: calc(10px + var(--grip-l)); bottom: calc(42px + var(--grip-b)); z-index: 900;
  }
  .key-btn {
    display: flex; align-items: center; gap: 7px;
    font-family: var(--display); font-size: 11px; color: #b3a68a;
    background: rgba(26, 26, 26, .86); border: 1px solid var(--line);
    border-radius: 7px; padding: 5px 9px; backdrop-filter: blur(6px);
    cursor: pointer;
  }
  .approx-key.pinned .key-btn { border-color: #7a5c34; color: #c2a878; }
  /* The note. The outer box is a transparent bridge over the gap above the
     key, so a pointer moving up into the note doesn't drop the hover on the way;
     the card inside is what you see, and scrolls if the window is short. */
  .approx-tip {
    position: absolute; left: 0; bottom: 100%; padding-bottom: 6px;
    width: 280px; max-width: calc(var(--map-w) - 20px - var(--grip-l) - var(--grip-r));
    visibility: hidden; opacity: 0; transform: translateY(4px);
    transition: opacity .14s, transform .14s, visibility 0s .14s;
  }
  .approx-key.pinned .approx-tip,
  .key-btn:focus-visible + .approx-tip,
  .approx-tip:focus-within {
    visibility: visible; opacity: 1; transform: none;
    transition: opacity .14s, transform .14s, visibility 0s;
  }
  /* Only where there is a real hover. A phone keeps :hover after a tap, which
     would leave the note stuck open with nothing to say why. */
  @media (hover: hover) {
    .approx-key:hover .key-btn { border-color: #7a5c34; color: #c2a878; }
    .approx-key:hover .approx-tip {
      visibility: visible; opacity: 1; transform: none;
      transition: opacity .14s .1s, transform .14s .1s, visibility 0s .1s;
    }
  }
  .tip-card {
    max-height: calc(var(--map-h) - 90px - var(--grip-b)); overflow-y: auto;
    background: rgba(26, 26, 26, .95); border: 1px solid var(--line-2); border-radius: 9px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, .5); backdrop-filter: blur(8px);
    padding: 11px 12px; font-family: var(--display);
  }
  .tip-h { font-size: 13px; color: var(--text); }
  .tip-body {
    margin: 6px 0 0; font-size: 12px; color: #c2c6cd; line-height: 1.5;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .tip-card .era-frame { margin-top: 10px; }
  /* Four of the lands' own colors side by side, because every land now has one. */
  .approx-key .key-band {
    width: 20px; height: 9px; border-radius: 2px; flex: none; opacity: .9;
    background: linear-gradient(90deg,
      #7f7b33 0 25%, #c8702c 25% 50%, #7a9cc2 50% 75%, #8e5588 75% 100%);
  }

  .status {
    position: absolute; left: calc(10px + var(--grip-l)); bottom: calc(10px + var(--grip-b));
    z-index: 900; display: flex; gap: 8px;
    pointer-events: none; max-width: calc(100% - 20px - var(--grip-l) - var(--grip-r));
    align-items: center; font-size: 11px; color: var(--dim);
    background: rgba(26, 26, 26, .86); border: 1px solid var(--line);
    border-radius: 7px; padding: 5px 9px; backdrop-filter: blur(6px);
  }
  .status .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--focus); flex: none; }
  .status.idle .dot { background: #4a7c50; }

  /* ---------------- what you tapped ---------------- */
  .info {
    position: absolute; top: 10px; right: calc(10px + var(--grip-r));
    bottom: calc(10px + var(--grip-b)); width: 330px;
    max-width: calc(100% - 20px - var(--grip-l) - var(--grip-r)); z-index: 950;
    background: rgba(26, 26, 26, .95); border: 1px solid var(--line-2); border-radius: 11px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, .5); backdrop-filter: blur(8px);
    display: flex; flex-direction: column; overflow: hidden;
    font-family: var(--display);
  }
  .info :global(.info-close),
  .era-card :global(.info-close) {
    position: absolute; top: 2px; right: 2px; z-index: 2;
  }
  .info-body { overflow-y: auto; padding: 14px 15px; }

  /* Milonga ships one weight, so anything here asking for bold gets a
     synthesized smear instead. Emphasis comes from size and color. */
  .info-name { font-size: 18px; font-weight: 400; padding-right: 30px; }
  .info-sub {
    font-size: 11.5px; color: var(--dim); margin-top: 3px;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .info-where {
    margin-top: 10px; font-size: 12px; color: var(--dim); line-height: 1.5;
    border-left: 2px solid var(--line-2); padding-left: 9px;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .info-where b { color: var(--text); font-weight: 400; }
  /* Journey context on a stop. The colored rule down the left is the journey's
     own color, which is what ties the panel to the line on the map without
     repeating a legend. */
  .jx {
    margin-top: 10px; padding: 8px 0 2px 9px;
    border-left: 2px solid var(--line-2);
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .jx-top { display: flex; align-items: center; gap: 6px; }
  .jx-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .jx-name { font-size: 12px; font-weight: 600; }
  .jx-meta { font-size: 11.5px; color: var(--dim); margin-top: 3px; line-height: 1.45; }
  .jx-note {
    font-size: 11.5px; color: var(--dim); margin-top: 5px;
    line-height: 1.45; font-style: italic;
  }

  /* Two slots, always both present: an end of the journey keeps its empty half
     so the remaining arrow does not slide across when you reach it. */
  .jx-steps { display: flex; gap: 6px; margin-top: 8px; }
  .jx-step {
    flex: 1 1 0; min-width: 0;
    display: flex; align-items: center; gap: 6px;
    background: rgba(255, 255, 255, .04);
    border: 1px solid rgba(255, 255, 255, .08);
    border-radius: 5px; padding: 5px 7px;
    cursor: pointer; text-align: left;
    font-family: inherit; color: inherit;
  }
  .jx-step-r { justify-content: flex-end; text-align: right; }
  .jx-step:hover { background: rgba(255, 255, 255, .08); }
  .jx-step-off { opacity: .35; cursor: default; }
  .jx-step-off:hover { background: rgba(255, 255, 255, .04); }
  .jx-arrow { font-size: 13px; color: var(--faint); flex: none; }
  /* The label sits above the name so a long name has the full width to
     ellipsize into rather than sharing the line with "Next". */
  .jx-step-t {
    min-width: 0; font-size: 12px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .jx-step-t em {
    display: block; font-style: normal; font-size: 10px;
    letter-spacing: .08em; text-transform: uppercase; color: var(--faint);
  }
  .jx-total { font-size: 11px; color: var(--faint); margin-top: 7px; }

  /* The chooser, for a place several journeys pass through. No colored rule
     down its left edge, unlike every other .jx: the rule states which journey
     the block belongs to, and the whole point here is that it belongs to none
     of them yet. Each row carries its own color instead. */
  .jx-pick { border-left-color: var(--line-2); padding-left: 0; border-left-width: 0; }
  .jx-pick-head {
    font-size: 10px; letter-spacing: .08em; text-transform: uppercase;
    color: var(--faint); margin-bottom: 6px;
  }
  .jx-pick-one {
    display: flex; align-items: center; gap: 7px; width: 100%;
    margin-bottom: 5px; padding: 7px 8px;
    background: rgba(255, 255, 255, .04);
    border: 1px solid rgba(255, 255, 255, .08);
    border-left: 2px solid;
    border-radius: 5px; cursor: pointer; text-align: left;
    font-family: inherit; color: inherit;
  }
  .jx-pick-one:hover { background: rgba(255, 255, 255, .09); }
  .jx-pick-t { min-width: 0; flex: 1 1 auto; }
  .jx-pick-t b { display: block; font-size: 12px; font-weight: 600; }
  /* What the place is to this journey — begins, ends, passes through — which is
     the difference the reader is actually choosing between. */
  .jx-pick-t em { display: block; font-style: normal; font-size: 11px; color: var(--dim); }

  /* A later call at the same place, indented under the journey it belongs to
     rather than standing as a choice of its own — it is the same journey, at a
     different point in it. */
  .jx-pick-again {
    display: block; width: 100%; margin: -2px 0 5px 20px;
    padding: 2px 0; background: none; border: 0; cursor: pointer;
    text-align: left; font-family: inherit; font-size: 11px; color: var(--faint);
  }
  .jx-pick-again:hover { color: var(--text); }

  /* The other journeys through a place, under one already being followed. Quiet
     on purpose: it is an aside, not a second chooser competing with the arrows
     directly above it. */
  .jx-also { margin-top: 7px; }
  .jx-also-one {
    display: flex; align-items: center; gap: 6px; width: 100%;
    padding: 3px 0; background: none; border: 0; cursor: pointer;
    text-align: left; font-family: inherit; font-size: 11px; color: var(--dim);
  }
  .jx-also-one:hover { color: var(--text); }
  .jx-also-one b { font-weight: 600; }
  .jx-dot-sm { width: 6px; height: 6px; }

  .info-h {
    margin: 15px 0 7px; font-size: 11px; letter-spacing: .1em; text-transform: uppercase;
    color: var(--faint); font-weight: 400;
  }

  /* ---------------- how far ---------------- */
  /* The prompt sits where the eye already is, over the map's top edge, and
     says which end it wants. Its rose border is the navbar button's, so the
     two read as one mode. */
  .measure-prompt {
    position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
    z-index: 940; display: flex; align-items: center; gap: 8px;
    max-width: calc(100% - 20px - var(--grip-l) - var(--grip-r));
    background: rgba(26, 26, 26, .92); border: 1px solid var(--focus);
    border-radius: 999px; padding: 5px 5px 5px 14px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, .45); backdrop-filter: blur(6px);
    font-family: var(--display); font-size: 13px; color: var(--text);
  }
  .measure-prompt > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .measure-prompt b { font-weight: 400; color: var(--focus); }
  .mx-arrow { color: var(--dim); }
  .mx {
    margin-top: 10px; border-left: 2px solid #9a3412; padding-left: 9px;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .mx-row {
    display: flex; justify-content: space-between; gap: 10px;
    font-size: 12.5px; line-height: 1.7; color: var(--dim);
  }
  .mx-row b { color: var(--text); font-weight: 500; text-align: right; }
  .mx-note {
    font-size: 11px; color: var(--faint); line-height: 1.45; margin-top: 5px;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .mx-actions { display: flex; gap: 6px; margin-top: 12px; }
  .mx-btn {
    flex: 1 1 0; padding: 6px 8px; border-radius: 5px; cursor: pointer;
    background: rgba(255, 255, 255, .04); border: 1px solid rgba(255, 255, 255, .08);
    color: var(--text); font-family: inherit; font-size: 12px;
  }
  .mx-btn:hover { background: rgba(255, 255, 255, .08); }

  /* The thumbnail on the place panel. Sized so the panel still leads with the
     name and the verses; the picture is an invitation, not the subject. It
     opens full screen in the app's own viewer — never a jump out to Wikimedia.
     The credit there is a caption link, to be tapped on purpose or ignored. */
  .info-photo {
    position: relative; display: block; width: 100%; padding: 0;
    margin: 8px 0 10px; border-radius: 6px; overflow: hidden;
    cursor: zoom-in; background: #cfc4a8; line-height: 0;
    border: 1px solid rgba(0, 0, 0, .12);
  }
  .info-photo img { width: 100%; height: 132px; object-fit: cover; display: block; }
  .info-photo .shot-credit {
    position: absolute; left: 0; right: 0; bottom: 0; padding: 4px 7px;
    font-size: 10.5px; line-height: 1.3; color: #efe9db; text-align: left;
    background: linear-gradient(to top, rgba(0, 0, 0, .7), rgba(0, 0, 0, 0));
  }

  /* Verse list — the same shape as the word study, the encyclopedia and Nave's:
     a caret and a colored book name, then full-width rows with the book's
     color down the left edge. Deliberately not chips. */
  .vb-group { border-top: 1px solid rgba(255, 255, 255, .07); }
  .vb-header {
    display: flex; align-items: center; gap: 8px; width: 100%;
    background: none; border: none; color: var(--text);
    font-family: inherit; font-size: 13.5px; text-align: left;
    padding: 7px 4px; cursor: pointer;
  }
  .vb-header:hover { background: rgba(255, 255, 255, .04); }
  .vb-caret { font-size: 10px; }
  .vb-name { flex: 1; font-weight: 400; }
  .vb-count { color: var(--dim); font-size: 12px; }

  .vb-refs { display: none; flex-direction: column; gap: 4px; padding: 4px 4px 10px 24px; }
  .vb-group.open .vb-refs { display: flex; }

  .vb-ref {
    display: block; width: 100%; text-align: left;
    background: rgba(255, 255, 255, .04);
    border: 1px solid rgba(255, 255, 255, .08);
    border-left: 3px solid;
    border-radius: 5px; padding: 6px 9px; cursor: pointer;
    font-family: var(--display);
  }
  .vb-ref:hover { background: rgba(255, 255, 255, .08); }
  .vb-ref-label { font-size: 12px; font-weight: 600; }
  .vb-ref-text {
    display: block; color: #c2c6cd; font-size: 12.5px; margin-top: 3px; line-height: 1.45;
  }
  /* The place's own name inside the verse, in the same amber the encyclopedia
     marks it with — the two lists are the same list, so they read the same. */
  .vb-ref-text :global(mark) {
    background: rgba(249, 115, 22, 0.35);
    color: #fdba74;
    border-radius: 2px;
    padding: 0 1px;
  }

  /* ---------------- the era card ---------------- */
  /* Bottom-left on a wide window, beside the map it describes; a sheet across
     the foot on a narrow or upright one. Under the place panel (950), so a
     place opened from here reads on top of the era it came from. */
  .era-card {
    position: absolute; left: calc(10px + var(--grip-l)); bottom: calc(10px + var(--grip-b));
    width: 340px; max-width: calc(100% - 20px - var(--grip-l) - var(--grip-r));
    max-height: calc(100% - 20px - var(--grip-b)); z-index: 940;
    background: rgba(26, 26, 26, .95); border: 1px solid var(--line-2); border-radius: 11px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, .5); backdrop-filter: blur(8px);
    display: flex; flex-direction: column; overflow: hidden;
    font-family: var(--display);
  }
  .era-card.sheet {
    left: 0; right: 0; bottom: 0; width: auto; max-width: none; max-height: 50%;
    border-radius: 14px 14px 0 0; border-bottom: 0;
  }
  .era-body { overflow-y: auto; padding: 14px 15px; }
  .era-years { margin-top: 6px; }
  .era-blurb {
    margin: 9px 0 0; font-size: 12.5px; color: #c2c6cd; line-height: 1.5;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .era-frame {
    display: block; margin-top: 11px; padding: 6px 10px; border-radius: 6px; cursor: pointer;
    background: var(--chrome-2); border: 1px solid var(--line-2); color: var(--text);
    font-family: inherit; font-size: 12px;
  }
  .era-frame:hover { border-color: var(--focus); color: var(--focus); }
  .era-chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .era-chip {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 4px 9px; border-radius: 5px; cursor: pointer;
    background: rgba(255, 255, 255, .04); border: 1px solid rgba(255, 255, 255, .08);
    border-left: 3px solid rgba(255, 255, 255, .08);
    color: var(--text); font-family: var(--display);
    font-size: 12px;
  }
  .era-chip:hover { background: rgba(255, 255, 255, .09); }
  .era-chip.on { background: rgba(255, 255, 255, .13); border-color: rgba(255, 255, 255, .3); }
  .era-swatch { width: 9px; height: 9px; border-radius: 2px; flex: none; }
  .era-row {
    display: flex; align-items: baseline; gap: 8px; width: 100%;
    padding: 6px 4px; background: none; border: 0; border-top: 1px solid rgba(255, 255, 255, .06);
    color: var(--text); cursor: pointer; text-align: left;
    font-family: var(--display); font-size: 12.5px;
  }
  .era-row:hover:not(:disabled) { background: rgba(255, 255, 255, .04); }
  .era-row:disabled { cursor: default; color: var(--dim); }
  .era-row-name { flex: 1; min-width: 0; }
  .era-row-meta { color: var(--faint); font-size: 11px; flex: none; }
  .era-more {
    margin-top: 4px; padding: 4px 0; background: none; border: 0; cursor: pointer;
    color: var(--dim); font-family: inherit; font-size: 11.5px;
  }
  .era-more:hover { color: var(--text); }

  /* ---------------- timeline ---------------- */
  /* One compact row: the era on the left, the slider filling the rest. The
     detail lives in the era card, opened from the caption, so the bar doesn't
     eat the map. */
  .timeline-bar {
    flex: none; background: #151515; border-top: 1px solid var(--line);
    padding: 6px calc(14px + var(--grip-r))
      calc(6px + env(safe-area-inset-bottom) + var(--grip-b)) calc(14px + var(--grip-l));
    display: flex; gap: 14px; align-items: center;
    font-family: var(--display);
  }
  .tl-caption {
    flex: none; width: 230px; cursor: pointer; border-radius: 7px;
    padding: 4px 8px; position: relative;
  }
  @container (max-width: 560px) { .tl-caption { width: 140px; } }
  .tl-caption:hover { background: #1f1f1f; }
  .tl-caption.on { background: #232323; }
  .tl-caption:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .tl-title {
    font-size: 13px; font-weight: 600; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis;
  }
  .tl-years {
    font-size: 10.5px; letter-spacing: .07em; text-transform: uppercase;
    color: #c98b3a; margin-top: 1px; display: flex; align-items: center; gap: 6px;
  }
  .tl-years .tl-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
  .tl-dot.attested { background: #8fc296; }
  .tl-dot.approximate { background: #c98b3a; }

  .tl-note {
    font-size: 11px; color: var(--faint); margin-top: 7px; line-height: 1.4;
    border-left: 2px solid var(--line-2); padding-left: 7px;
  }
  /* Shown on the one era where the map stops approximating shapes and starts
     drawing surveyed ones. Warm rather than warning: it marks a change in what
     the map is claiming, not a problem. */
  .tl-seam {
    font-size: 11px; color: #c2a878; margin-top: 8px; line-height: 1.45;
    border-left: 2px solid #7a5c34; padding-left: 7px;
  }
  .tl-tag {
    display: inline-block; margin-top: 8px; padding: 2px 8px; border-radius: 999px;
    font-size: 10px; letter-spacing: .07em; text-transform: uppercase;
  }
  .tl-tag.attested { background: rgba(90, 140, 95, .16); color: #8fc296; border: 1px solid rgba(143, 194, 150, .3); }
  .tl-tag.approximate { background: rgba(201, 139, 58, .14); color: #c98b3a; border: 1px solid rgba(201, 139, 58, .32); }

  .tl-controls { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; }
  .tl-play {
    width: 30px; height: 30px; flex: none; border-radius: 50%; cursor: pointer; padding: 0;
    border: 1px solid var(--line-2); background: var(--chrome-2); color: var(--text);
    display: grid; place-items: center; font-size: 11px;
  }
  .tl-play:hover { border-color: var(--focus); color: var(--focus); }
  .tl-play:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }

  .tl-lab {
    position: absolute; top: 20px; font-size: 9.5px; color: var(--faint);
    transform: translateX(-50%); white-space: nowrap; pointer-events: none;
    font-variant-numeric: tabular-nums;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  }
  .tl-lab.on { color: var(--text); }

  /* The rail changes color where the evidence changes character: amber while
     the map shows lands named in Scripture, green once borders are surveyed. */
  .tl-track {
    position: relative; flex: 1; min-width: 0; height: 34px;
    touch-action: none; cursor: pointer;
  }
  .tl-track:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 6px; }
  .tl-rail {
    position: absolute; left: 0; right: 0; top: 9px; height: 4px; border-radius: 2px;
    background: linear-gradient(to right,
      rgba(201, 139, 58, .5) 0%, rgba(201, 139, 58, .5) var(--split, 50%),
      rgba(143, 194, 150, .45) var(--split, 50%), rgba(143, 194, 150, .45) 100%);
  }
  .tl-tick {
    position: absolute; top: 5px; width: 2px; height: 12px; margin-left: -1px;
    background: #4a4a46; border-radius: 1px;
  }
  .tl-tick.on { background: var(--text); height: 18px; top: 2px; }
  .tl-knob {
    position: absolute; top: 2px; width: 17px; height: 17px; margin-left: -8.5px;
    border-radius: 50%; background: var(--text); border: 4px solid #151515;
    box-shadow: 0 0 0 1px var(--line-2); pointer-events: none;
  }
  /* Only on full motion in Settings → Appearance → Motion (which follows
     the device's own switch by default). */
  :global(:root[data-motion="full"]) .tl-knob { transition: left .2s ease; }

  /* ---------------- not installed ---------------- */
  .gate {
    position: absolute; inset: 0; z-index: 2000; display: grid; place-items: center;
    padding: 24px; background: var(--chrome); overflow-y: auto;
  }
  .gate-card { max-width: 380px; text-align: center; color: var(--dim); font-size: 13px; line-height: 1.6; }
  .gate-title { font-family: var(--display); font-size: 17px; color: var(--text); margin-bottom: 10px; }
</style>

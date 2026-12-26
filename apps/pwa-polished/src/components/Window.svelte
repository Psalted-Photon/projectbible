<script lang="ts">
  import { ArrowLineLeft, ArrowLineUp, ArrowLineDown, ArrowLineRight } from "phosphor-svelte";
  import { windowStore, type WindowState, type WindowEdge } from "../lib/stores/windowStore";
  import { pendingCloseEdge } from "../stores/paneStore";
  import { swapWindowContent, openHarmonyView, openFamilyTree, type WindowChoice, type HarmonyChoice } from "../lib/windowTypes";
  import { onMount } from 'svelte';
  import WindowTypeMenu from "./WindowTypeMenu.svelte";
  import HarmonyPicker from "./HarmonyPicker.svelte";
  import PackUpdateNotice from "./PackUpdateNotice.svelte";
  import { WINDOW_PACKS } from "../lib/packUpdates";
  import { arrive, fadeIn } from "../lib/motion";
  import CloseX from "./CloseX.svelte";

  export let window: WindowState;

  /** The packs this window's content reads, so it can say when one has a new version. */
  $: updatePacks = WINDOW_PACKS[window.contentType];

  // Send this window to another edge. The reader re-insets itself from the
  // store, so nothing here has to know about the layout.
  // An arrow running into a line: send the window to that edge.
  const EDGES: { edge: WindowEdge; label: string; glyph: typeof ArrowLineLeft }[] = [
    { edge: 'left', label: 'Dock left', glyph: ArrowLineLeft },
    { edge: 'top', label: 'Dock top', glyph: ArrowLineUp },
    { edge: 'bottom', label: 'Dock bottom', glyph: ArrowLineDown },
    { edge: 'right', label: 'Dock right', glyph: ArrowLineRight },
  ];

  function moveTo(edge: WindowEdge) {
    if (suppressClick) return;
    if (edge === window.edge) return;
    windowStore.setWindowEdge(window.id, edge);
  }

  let isDraggingResize = false;
  let dragStartPos = 0;
  let startSize = 0;
  let isInCloseZone = false;

  // A press on the header that hasn't yet moved far enough to count as a drag.
  // The header carries the dock arrows and the close button, so grabbing it can
  // mean either thing; which one it was is only known once the pointer moves.
  let pendingHeaderDrag = false;
  // Set once a header press turns into a real drag, so the click that arrives
  // on mouseup doesn't also dock or close the panel.
  let suppressClick = false;

  /** How far the pointer must travel on the resize axis before a press on the
      header stops being a button click and becomes a resize. */
  const DRAG_THRESHOLD_PX = 4;

  // Swap: the same list the apps button drops down, picking what this window
  // shows instead. A brand-new window has its tile grid for that already.
  let swapButton: HTMLElement;
  let swapOpen = false;
  let showHarmonyPicker = false;

  function toggleSwap() {
    if (suppressClick) return;
    swapOpen = !swapOpen;
  }

  function pickSwap(e: CustomEvent<WindowChoice>) {
    swapOpen = false;
    const type = e.detail;
    if (type === 'harmony') {
      showHarmonyPicker = true;
      return;
    }
    // The tree opens over everything; this window keeps what it was showing.
    if (type === 'tree') {
      openFamilyTree();
      return;
    }
    swapWindowContent(window.id, type);
  }

  // Harmonies is full-screen, so the window that asked for it goes, as it
  // does from a new window's tile grid.
  function openHarmony(e: CustomEvent<HarmonyChoice>) {
    showHarmonyPicker = false;
    openHarmonyView(e.detail, window.id);
  }

  /** Light the screen-edge strip red too, as panes do, while a release would close. */
  function setCloseZone(on: boolean) {
    isInCloseZone = on;
    const edge = window.edge === 'harmony' ? null : window.edge;
    pendingCloseEdge.set(on ? edge : null);
  }

  onMount(() => {
    const windowNumber = window.id.split('-')[1];
    console.log(`🎨 WINDOW ${windowNumber} MOUNTED:`, {
      edge: window.edge,
      size: `${window.size.toFixed(1)}%`,
      contentType: window.contentType
    });
  });

  // Track size changes reactively
  $: if (window.size !== undefined) {
    const windowNumber = window.id.split('-')[1];
    console.log(`📊 WINDOW ${windowNumber} SIZE REACTIVE UPDATE:`, {
      edge: window.edge,
      newSize: `${window.size.toFixed(1)}%`
    });
  }

  /** The pointer coordinate on whichever axis this panel resizes along. */
  function axisPos(e: MouseEvent | TouchEvent): number {
    const clientPos = 'touches' in e ? e.touches[0] : e;
    return window.edge === 'left' || window.edge === 'right'
      ? clientPos.clientX
      : clientPos.clientY;
  }

  /** Arm a drag from the given start coordinate, without engaging it yet. */
  function armResize(startPos: number) {
    dragStartPos = startPos;
    startSize = window.size;
  }

  function engageResize() {
    isDraggingResize = true;
    windowStore.setResizing(window.id, true);

    const windowNumber = window.id.split('-')[1];
    console.log(`🔹 WINDOW ${windowNumber} RESIZE START:`, {
      edge: window.edge,
      currentSize: `${window.size.toFixed(1)}%`
    });
  }

  /** The edge strip. Nothing to click inside it, so it drags immediately. */
  function handleResizeStart(e: MouseEvent | TouchEvent) {
    armResize(axisPos(e));
    engageResize();
    e.preventDefault();
  }

  /**
   * The header bar. Same drag, but deferred: it only becomes a resize once the
   * pointer has moved past the threshold, so tapping an arrow still docks.
   *
   * preventDefault is for mouse only. On mousedown it suppresses the text
   * selection a drag would otherwise paint, and the click still fires after it.
   * On touchstart it would cancel the synthesized click and kill the buttons,
   * so scrolling is held off with `touch-action: none` in the CSS instead.
   */
  function handleHeaderDragStart(e: MouseEvent | TouchEvent) {
    suppressClick = false;
    pendingHeaderDrag = true;
    armResize(axisPos(e));

    if (!('touches' in e)) e.preventDefault();
  }

  function handleResizeMove(e: MouseEvent | TouchEvent) {
    if (pendingHeaderDrag && !isDraggingResize) {
      if (Math.abs(axisPos(e) - dragStartPos) < DRAG_THRESHOLD_PX) return;
      suppressClick = true;
      engageResize();
    }
    if (!isDraggingResize) return;

    const clientPos = 'touches' in e ? e.touches[0] : e;
    const screenSize = window.edge === 'left' || window.edge === 'right' 
      ? globalThis.window.innerWidth 
      : globalThis.window.innerHeight;
    
    let currentPos = 0;
    let delta = 0;
    
    if (window.edge === 'left' || window.edge === 'right') {
      currentPos = clientPos.clientX;
      delta = currentPos - dragStartPos;
    } else {
      currentPos = clientPos.clientY;
      delta = currentPos - dragStartPos;
    }

    // Convert delta to percentage
    const deltaPercent = (delta / screenSize) * 100;
    
    // Adjust based on edge
    let newSize = startSize;
    if (window.edge === 'right') {
      // RIGHT panel: handle is on LEFT side
      // Drag LEFT (negative delta) = make panel BIGGER
      // Drag RIGHT (positive delta) = make panel SMALLER
      newSize = startSize - deltaPercent;
    } else if (window.edge === 'left') {
      // LEFT panel: handle is on RIGHT side  
      // Drag RIGHT (positive delta) = make panel BIGGER
      newSize = startSize + deltaPercent;
    } else if (window.edge === 'bottom') {
      // BOTTOM panel: handle is on TOP (opposite side like RIGHT)
      // Drag UP (negative delta) = make panel BIGGER
      // Drag DOWN (positive delta) = make panel SMALLER
      newSize = startSize - deltaPercent;
    } else {
      // TOP panel: handle is on BOTTOM (same side as LEFT)
      // Drag DOWN (positive delta) = make panel BIGGER
      newSize = startSize + deltaPercent;
    }

    const windowNumber = window.id.split('-')[1];
    if (Math.abs(delta) > 50) { // Only log significant movements
      console.log(`🔧 WINDOW ${windowNumber} RESIZE MOVE:`, {
        edge: window.edge,
        dragStartPos: `${dragStartPos}px`,
        currentPos: `${currentPos}px`,
        delta: `${delta}px`,
        screenSize: `${screenSize}px`,
        deltaPercent: `${deltaPercent.toFixed(1)}%`,
        startSize: `${startSize.toFixed(1)}%`,
        calculatedNewSize: `${newSize.toFixed(1)}%`
      });
    }

    // Close zone: fires the moment unclamped size drops below the 10% minimum —
    // the instant the user pushes "through" where the window stopped. Zero dead zone.
    setCloseZone(newSize < 10);

    windowStore.updateWindowSize(window.id, newSize);
  }

  function handleResizeEnd() {
    pendingHeaderDrag = false;
    if (!isDraggingResize) return;

    const windowNumber = window.id.split('-')[1];
    console.log(`✅ WINDOW ${windowNumber} RESIZE END:`, {
      edge: window.edge,
      finalSize: `${window.size.toFixed(1)}%`
    });

    isDraggingResize = false;
    windowStore.setResizing(window.id, false);

    const closing = isInCloseZone;
    setCloseZone(false);
    if (closing) {
      windowStore.closeWindow(window.id);
    }
  }

  function handleCloseClick() {
    if (suppressClick) return;
    windowStore.closeWindow(window.id);
  }

  // The reference works put an alphabet rail and per-row buttons hard
  // against the panel's inner edge — the same strip the resize grip covers.
  // They get an inset; nothing else needs one.
  $: isLibrary = ['isbe', 'naves', 'person', 'wordstudy', 'strongs'].includes(window.contentType);

  // Showing something else fades the new content in. Not between the five
  // reference works: their tabs slide the page across themselves.
  let contentEl: HTMLDivElement;
  let shownType = window.contentType;
  $: if (window.contentType !== shownType) {
    const tabbed = isLibrary && ['isbe', 'naves', 'person', 'wordstudy', 'strongs'].includes(shownType);
    shownType = window.contentType;
    if (!tabbed) fadeIn(contentEl);
  }
</script>

<svelte:window 
  on:mousemove={handleResizeMove} 
  on:mouseup={handleResizeEnd}
  on:touchmove={handleResizeMove}
  on:touchend={handleResizeEnd}
/>

<!-- `themed` is a whole-panel color inversion on the light and sepia themes.
     Maps can't take it (the tiles invert), nor can the art gallery for the same
     reason -- paintings came out as color negatives -- nor Connections, whose
     canvas paints the reader's theme in real colors, nor a verse's commentary
     pill window, which has always been dark -- and neither can the encyclopedia or
     a person's bio, which paint their own dark card in every theme so a pinned
     page looks exactly like the modal it came out of. -->
<div
  in:arrive
  class="panel panel-{window.edge} panel-{window.contentType}"
  class:themed={!['map', 'connections', 'art', 'annotation', 'isbe', 'person', 'naves', 'wordstudy', 'strongs'].includes(window.contentType)}
  style="
    {window.edge === 'left' || window.edge === 'right' ? `width: ${window.size}%` : `height: ${window.size}%`};
  "
  class:resizing={window.isResizing}
>
  <!-- Resize handle -->
  <div 
    class="resize-handle resize-{window.edge}"
    class:close-zone={isInCloseZone}
    on:mousedown={handleResizeStart}
    on:touchstart={handleResizeStart}
    role="button"
    tabindex="-1"
    aria-label="Resize panel"
  ></div>

  <!-- Panel header. Doubles as the main resize grip — see the CSS below. The
       accessible name for resizing stays on the handle above, which is the
       same gesture; no role here, so the buttons inside keep theirs. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="panel-header header-{window.edge}"
    class:close-zone={isInCloseZone}
    on:mousedown={handleHeaderDragStart}
    on:touchstart={handleHeaderDragStart}
  >
    <div class="edge-buttons">
      {#each EDGES as e}
        <button
          class="edge-button"
          class:current={window.edge === e.edge}
          on:click={() => moveTo(e.edge)}
          aria-disabled={window.edge === e.edge}
          title={e.label}
          aria-label={e.label}
        ><svelte:component this={e.glyph} size="1.15em" weight="bold" /></button>
      {/each}
    </div>
    {#if window.contentType !== 'selector'}
      <button
        class="edge-button swap-button"
        class:open={swapOpen}
        bind:this={swapButton}
        on:click={toggleSwap}
        title="Show something else here"
        aria-label="Show something else here"
        aria-haspopup="menu"
        aria-expanded={swapOpen}
      ><!-- SquaresFour's bold outlines split into one path per square, in the
           nav bar apps button's four colors and order. -->
        <svg width="11" height="11" viewBox="0 0 256 256" aria-hidden="true">
          <path fill="#fb7185" d="M100,36H56A20,20,0,0,0,36,56v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V56A20,20,0,0,0,100,36ZM96,96H60V60H96Z" />
          <path fill="#a3e635" d="M200,36H156a20,20,0,0,0-20,20v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V56A20,20,0,0,0,200,36Zm-4,60H160V60h36Z" />
          <path fill="#4a90e2" d="M100,136H56a20,20,0,0,0-20,20v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V156A20,20,0,0,0,100,136Zm-4,60H60V160H96Z" />
          <path fill="#fde047" d="M200,136H156a20,20,0,0,0-20,20v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V156A20,20,0,0,0,200,136Zm-4,60H160V160h36Z" />
        </svg></button>
    {/if}
    <CloseX tall class="window-close" label="Close panel" on:click={handleCloseClick} />
  </div>

  {#if swapOpen && swapButton}
    <WindowTypeMenu
      anchor={swapButton}
      heading="Show here instead"
      current={window.contentType}
      on:pick={pickSwap}
      on:close={() => (swapOpen = false)}
    />
  {/if}

  {#if showHarmonyPicker}
    <HarmonyPicker
      on:choose={openHarmony}
      on:close={() => (showHarmonyPicker = false)}
    />
  {/if}

  {#if updatePacks}
    <PackUpdateNotice packs={updatePacks.packs} reloads={updatePacks.reloads ?? false} />
  {/if}

  <!-- Panel content -->
  <div class="panel-content" class:library={isLibrary} bind:this={contentEl}>
    <slot />
  </div>
</div>

<style>
  .panel {
    position: relative;
    background: #2a2a2a;
    border: 1px solid #444;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-sizing: border-box;
    pointer-events: auto;
  }

  .panel-left,
  .panel-right {
    height: 100%;
    flex-shrink: 0;
  }

  .panel-top,
  .panel-bottom {
    width: 100%;
    flex-shrink: 0;
  }

  /* The inner edge: a faint indigo seam rather than a solid stripe, to match
     the glass header. Still 2px so the edge you grab stays findable. */
  .panel-left {
    border-right: 2px solid rgba(102, 126, 234, 0.26);
  }

  .panel-right {
    border-left: 2px solid rgba(102, 126, 234, 0.26);
  }

  .panel-top {
    border-bottom: 2px solid rgba(102, 126, 234, 0.26);
  }

  .panel-bottom {
    border-top: 2px solid rgba(102, 126, 234, 0.26);
  }

  .resize-handle {
    position: absolute;
    background: transparent;
    z-index: 100;
    transition: background 0.2s;
  }

  .resize-handle:hover,
  .panel.resizing .resize-handle {
    background: rgba(102, 126, 234, 0.15);
  }

  /* Scoped under .panel.resizing to outrank the blue tint above it. As plain
     `.resize-handle.close-zone` it lost on specificity to the three-class
     selector — and since the close zone can only be entered mid-drag, that
     meant the red never once appeared. Losing nothing by narrowing it: the
     panel is always resizing when this class is set. */
  .panel.resizing .resize-handle.close-zone {
    background: rgba(220, 38, 38, 0.8);
  }

  .resize-left {
    right: -8px;
    top: 0;
    bottom: 0;
    width: 32px;
    cursor: ew-resize;
  }

  .resize-right {
    left: -8px;
    top: 0;
    bottom: 0;
    width: 32px;
    cursor: ew-resize;
  }

  .resize-top {
    bottom: -8px;
    left: 0;
    right: 0;
    height: 32px;
    cursor: ns-resize;
  }

  .resize-bottom {
    top: -8px;
    left: 0;
    right: 0;
    height: 32px;
    cursor: ns-resize;
  }

  /* Above the resize handle. The handle runs the full length of the panel's
     inner edge at z-index 100, which puts it over this strip on left-, right-
     and bottom-docked panels — the close button there was unclickable, and the
     edge buttons would have been too.

     Which is why this bar is itself a resize grip. It was covering the part of
     the handle nearest the buttons and leaving only the few pixels overhanging
     outside the panel to grab; now the whole bar drags. `touch-action: none`
     stands in for the preventDefault that touchstart can't have without
     killing the buttons — see handleHeaderDragStart.

     The look is the ring's reference pill (RadialSelectionMenu .pill): a tint
     that's barely there, a blur, an edge line in the accent at about a quarter
     strength, and a drop shadow to lift it off the content below. */
  .panel-header {
    background: rgba(8, 8, 10, 0.06);
    border-bottom: 1px solid rgba(102, 126, 234, 0.26);
    box-shadow: 0 4.5px 8px rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(3px) saturate(1.1);
    -webkit-backdrop-filter: blur(3px) saturate(1.1);
    padding: 0 calc(2px * var(--bar-scale, 1));
    /* Arrows left, swap dead center, X right. The two outer columns share the
       spare width equally so the swap stays centered; when the panel gets
       narrow the arrows' column gives way first, so swap and X stay whole. */
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(auto, 1fr);
    align-items: center;
    min-height: calc(24px * var(--bar-scale, 1));
    flex-shrink: 0;
    position: relative;
    z-index: 101;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    transition: background 0.2s;
  }

  .header-left,
  .header-right {
    cursor: ew-resize;
  }

  .header-top,
  .header-bottom {
    cursor: ns-resize;
  }

  /* Same warning the edge handle gives, on the surface actually being dragged.
     Releasing here closes the panel.

     Blur off while it shows: on light and sepia the rule below puts a `filter`
     on this same element, and a filter on top of a backdrop-filter is where
     blurred backdrops go wrong. */
  .panel-header.close-zone {
    background: rgba(220, 38, 38, 0.8);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  /* The other half of why the warning was never seen: on light and sepia the
     panel carries `filter: invert(1) hue-rotate(180deg)` (App.svelte), which
     turns this red into cyan. Canceled by re-applying the same filter, the
     way .red-letter does. Maps and the encyclopedia never get .themed, so
     they're excluded and keep their red directly. */
  :global(body.light-theme) .panel.themed .panel-header.close-zone,
  :global(body.sepia-theme) .panel.themed .panel-header.close-zone,
  :global(body.light-theme) .panel.themed.resizing .resize-handle.close-zone,
  :global(body.sepia-theme) .panel.themed.resizing .resize-handle.close-zone {
    filter: invert(1) hue-rotate(180deg);
  }

  /* Four arrows with an arrow's width of empty space between each (17 x 7).
     On a window too narrow for that the spaces close up first, so no arrow is
     cut off until they've gone. Clips rather than pushing the close button off
     the end when a window is dragged down near its 10% minimum. */
  .edge-buttons {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1px;
    max-width: calc(119px * var(--bar-scale, 1));
    min-width: 0;
    overflow: hidden;
  }

  .edge-button {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.65);
    font-size: calc(9px * var(--bar-scale, 1));
    line-height: 1;
    width: calc(17px * var(--bar-scale, 1));
    height: calc(16px * var(--bar-scale, 1));
    border-radius: 2px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: background 0.2s, color 0.2s;
  }

  .edge-button:hover:not(.current) {
    background: rgba(255, 255, 255, 0.25);
    color: white;
  }

  /* The edge it's already on: shown filled in as a position marker rather than
     hidden, so the four together read as "here, and where else it can go".
     Marked aria-disabled rather than disabled — a real disabled button swallows
     mouse events, which would leave a dead spot in the drag surface. moveTo
     ignores it either way. Cursor comes from the header so it reads as part of
     the grip. */
  .edge-button.current {
    color: white;
    background: rgba(255, 255, 255, 0.28);
    cursor: inherit;
  }

  /* Twice an arrow's width at the same height, so it's an easy thumb target
     on a phone. The faint fill shows how far the target reaches. */
  .swap-button {
    grid-column: 2;
    width: calc(34px * var(--bar-scale, 1));
    background: rgba(255, 255, 255, 0.12);
  }

  .swap-button.open {
    color: white;
    background: rgba(255, 255, 255, 0.28);
  }

  /* Pinned to the third column so it stays at the right end even on the
     selector, which has no swap button in the middle. */
  .panel-header :global(.window-close) {
    grid-column: 3;
    justify-self: end;
  }

  .panel-content {
    flex: 1;
    overflow: auto;
    background: #1a1a1a;
  }

  /* The resize grip runs the panel's full height along its inner edge at
     z-index 100, and this content sits underneath it. The header escapes by
     being z-index 101, but on a left- or right-docked panel the grip covers a
     24px column of everything below — which is exactly where the alphabet rail
     and the row buttons live. So library content is inset clear of it.

     Top- and bottom-docked panels need nothing: there the grip lies along the
     header's own band, which is already above it. */
  .panel-right .panel-content.library {
    padding-left: 26px;
  }
  .panel-left .panel-content.library {
    padding-right: 26px;
  }

  /* Bar size: the header, its arrows, swap and X above all scale with
     --bar-scale (Settings → Appearance). */
  .swap-button :global(svg) {
    width: calc(11px * var(--bar-scale, 1));
    height: calc(11px * var(--bar-scale, 1));
  }
</style>

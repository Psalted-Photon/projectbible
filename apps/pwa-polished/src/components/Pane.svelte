<script lang="ts">
  import { fly } from "../lib/motion";
  import { get } from "svelte/store";
  import { paneStore, pendingCloseEdge, type PaneState } from "../stores/paneStore";
  import { parallelStore } from "../stores/parallelStore";
  import SettingsPane from "./panes/SettingsPane.svelte";
  import PacksPane from "./panes/PacksPane.svelte";
  import WakeAlarmPane from "./panes/WakeAlarmPane.svelte";
  import CloseX from "./CloseX.svelte";


  export let pane: PaneState;

  let isDraggingResize = false;
  let resizeStartPos = 0;
  let resizeStartSize = 0;

  // Set by the settings pane while its Appearance section is open, so the
  // reader behind shows its real colors and typeface as they are edited.
  let clearBackdrop = false;

  function handleClose() {
    paneStore.closePane(pane.id);
  }

  function handleBackdropClick() {
    handleClose();
  }

  let paneEl: HTMLElement;

  /**
   * Escape closes the pane on top. Only when nothing is drawn over it — another
   * pane, a modal, a card — and only once every other handler has had the
   * press, stepping aside if one took it, so one press never closes two
   * things. (The backdrop's own keydown never fired: it can't take focus.)
   */
  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented || !paneEl) return;
    // Asked now, before anything closing on this same press leaves the page.
    const r = paneEl.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !paneEl.contains(hit)) return;
    setTimeout(() => {
      if (!e.defaultPrevented) handleClose();
    }, 0);
  }

  function startResize(e: MouseEvent | TouchEvent) {
    isDraggingResize = true;

    const pos = "touches" in e ? e.touches[0] : e;
    resizeStartPos = pane.position === "bottom" ? pos.clientY : pos.clientX;
    resizeStartSize =
      pane.position === "bottom" ? pane.height || 50 : pane.width || 40;

    e.preventDefault();
  }

  // Reactive: true when this pane's drag is in the "will close" zone
  $: isPendingClose = $pendingCloseEdge === pane.position;

  function handleResizeMove(e: MouseEvent | TouchEvent) {
    if (!isDraggingResize) return;

    const pos = "touches" in e ? e.touches[0] : e;
    const currentPos = pane.position === "bottom" ? pos.clientY : pos.clientX;
    // Positive when the pointer has moved up or to the left.
    const delta = resizeStartPos - currentPos;

    const screenSize =
      pane.position === "bottom" ? window.innerHeight : window.innerWidth;
    const deltaPercent = (delta / screenSize) * 100;

    // The grip is on the pane's inner edge, so moving it away from the pane's
    // own side of the screen makes the pane bigger: leftwards for a right-hand
    // pane, upwards for a bottom one, rightwards for a left-hand one.
    let newSize =
      resizeStartSize +
      (pane.position === "left" ? -deltaPercent : deltaPercent);

    paneStore.resizePane(pane.id, newSize);

    // Fire the moment the unclamped size drops below the 20% minimum —
    // this is the exact instant the user has pushed as far as the pane goes.
    pendingCloseEdge.set(newSize < 20 ? pane.position : null);
  }

  function handleResizeEnd() {
    // Every open pane hears the release; only the one being dragged answers it,
    // or closing the top pane would close the ones under it too.
    if (!isDraggingResize) return;
    if (get(pendingCloseEdge) !== null) {
      handleClose();
    }
    pendingCloseEdge.set(null);
    isDraggingResize = false;
  }

  $: transitionConfig = {
    x: pane.position === "left" ? -100 : pane.position === "right" ? 100 : 0,
    y: pane.position === "bottom" ? 100 : 0,
    duration: 300,
    opacity: 1,
  };

  // Over Harmonies (8000) and the windows raised above it (8500), as well as
  // over the reader; otherwise Settings opened from a harmony opens behind it.
  // Opened from the loading card, it goes over full-screen views too.
  $: zBase = pane.onTop ? 10050 : $parallelStore.active ? 8600 : 100;

  $: paneStyle = `
    ${pane.position === "left" ? `left: 0; width: ${pane.width}%;` : ""}
    ${pane.position === "right" ? `right: 0; width: ${pane.width}%;` : ""}
    ${pane.position === "bottom" ? `bottom: 0; height: ${pane.height}%;` : ""}
    z-index: ${pane.zIndex + zBase};
  `;
</script>

<svelte:window
  on:mousemove={handleResizeMove}
  on:mouseup={handleResizeEnd}
  on:touchmove={handleResizeMove}
  on:touchend={handleResizeEnd}
  on:keydown={onWindowKeydown}
/>

<!-- Backdrop -->
<div
  class="backdrop"
  class:clear={clearBackdrop}
  role="none"
  style="z-index: {pane.zIndex + zBase - 1};"
  on:click={handleBackdropClick}
  transition:fly={{ opacity: 0, duration: 300 }}
></div>

<!-- Pane -->
<div
  bind:this={paneEl}
  class="pane themed {pane.position} pane-{pane.type}"
  style={paneStyle}
  transition:fly={transitionConfig}
>
  <!-- Resize handle -->
  <div
    class="resize-handle {pane.position}"
    class:pending-close={isPendingClose}
    role="slider"
    tabindex="0"
    aria-label="Resize pane"
    aria-valuenow={pane.position === 'bottom' ? pane.height : pane.width}
    aria-valuemin={20}
    aria-valuemax={80}
    aria-orientation={pane.position === 'bottom' ? 'horizontal' : 'vertical'}
    on:mousedown={startResize}
    on:touchstart={startResize}
  ></div>

  <!-- Close button, on the same row as each pane's title (their h2s leave room) -->
  <CloseX class="pane-close" on:click={handleClose} />

  <!-- Pane content -->
  <div class="pane-content">
    {#if pane.type === "settings"}
      <SettingsPane bind:clearBackdrop />
    {:else if pane.type === "packs"}
      <PacksPane />
    {:else if pane.type === "wakealarm"}
      <WakeAlarmPane />
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(4px);
    transition: background 0.25s ease, backdrop-filter 0.25s ease;
  }

  /* Still catches clicks — the reader is visible, not interactive. */
  .backdrop.clear {
    background: transparent;
    backdrop-filter: none;
  }

  .pane {
    position: fixed;
    background: #2a2a2a;
    box-shadow: 0 0 40px rgba(0, 0, 0, 0.5);
    display: flex;
    flex-direction: column;
  }

  .pane.left,
  .pane.right {
    top: 0;
    bottom: 0;
  }

  .pane.bottom {
    left: 0;
    right: 0;
  }

  .resize-handle {
    position: absolute;
    background: transparent;
    z-index: 10;
  }

  .resize-handle.left {
    right: -8px;
    top: 0;
    bottom: 0;
    width: 32px;
    cursor: ew-resize;
  }

  .resize-handle.right {
    left: -8px;
    top: 0;
    bottom: 0;
    width: 32px;
    cursor: ew-resize;
  }

  .resize-handle.bottom {
    top: -8px;
    left: 0;
    right: 0;
    height: 32px;
    cursor: ns-resize;
  }

  .resize-handle:hover {
    background: rgba(255, 255, 255, 0.1);
  }

  .resize-handle.pending-close {
    background: rgba(220, 30, 30, 0.75);
    transition: background 0.1s;
  }

  .pane :global(.pane-close) {
    position: absolute;
    top: 8px;
    right: 8px;
    z-index: 20;
  }

  .pane-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 8px 20px 20px;
  }
</style>

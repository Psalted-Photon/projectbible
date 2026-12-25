<script lang="ts">
  /**
   * The whole plan as a colored strip: a thin column for each day, as tall as
   * the time it takes, in its books' colors, with a lane for each track. Tap or
   * drag across it to pick a day. In a plan being read (`today` given), what's
   * still to read is faded.
   */
  import { onMount } from 'svelte';
  import { getBookColor, outlineColorFor } from '../../lib/bibleData';
  import { joinReadings } from '../../lib/planMaker/engine';
  import type { Plan } from '../../lib/planMaker/recipe';
  import { longDate, monthLabel } from '../../lib/planMaker/words';

  export let plan: Plan;
  /** Characters a minute. */
  export let pace: number;
  /** The day shown, as an index into plan.days. */
  export let picked: number;
  export let layout: 'line' | 'quarter' | 'month';
  export let theme: string;
  export let today: string | null = null;
  export let onPick: (index: number) => void;

  const LABEL_H = 16;
  const LANE_GAP = 4;
  const ROW_GAP = 10;
  const BARS_H = { line: 150, quarter: 84, month: 50 };

  let canvas: HTMLCanvasElement;
  let width = 0;
  let ready = false;
  let rows: number[][] = [];
  let dayWidth = 1;
  let rowHeight = 1;

  function rowsFor(): number[][] {
    if (layout === 'line') return [plan.days.map((_, i) => i)];
    const months = layout === 'month' ? 1 : 3;
    const out: number[][] = [];
    let seen = 0;
    let last = '';
    plan.days.forEach((day, i) => {
      const month = day.date.slice(0, 7);
      if (month !== last) {
        if (seen % months === 0) out.push([]);
        seen++;
        last = month;
      }
      out[out.length - 1].push(i);
    });
    return out;
  }

  function draw() {
    const ctx = canvas?.getContext('2d');
    if (!ctx || !width || !plan.days.length) return;
    const css = getComputedStyle(canvas);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const lanes = Math.max(1, plan.tracks.length);

    rows = rowsFor();
    const barsH = BARS_H[layout] * (1 + 0.25 * Math.max(0, lanes - 2));
    rowHeight = LABEL_H + barsH + ROW_GAP;
    const height = rows.length * rowHeight - ROW_GAP + 4;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dayWidth = width / Math.max(...rows.map((row) => row.length));
    /** Land on a real pixel, so thin columns stay crisp. */
    const snap = (x: number) => Math.round(x * dpr) / dpr;

    // One scale for every lane, so a minute is the same height in each.
    const tallest = new Array<number>(lanes).fill(0.01);
    for (const day of plan.days) {
      day.tracks.forEach((track, t) => {
        let chars = 0;
        for (const reading of track) chars += reading.chars;
        tallest[t] = Math.max(tallest[t], chars / pace);
      });
    }
    const scale = (barsH - LANE_GAP * (lanes - 1)) / tallest.reduce((a, b) => a + b, 0);
    const gap = dayWidth >= 5 ? 1 : 0;

    ctx.font = '11px -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textBaseline = 'top';

    rows.forEach((row, r) => {
      const top = r * rowHeight;
      const bars = top + LABEL_H;

      let labelEnd = -Infinity;
      row.forEach((i, col) => {
        const { date } = plan.days[i];
        if (col > 0 && !date.endsWith('-01')) return;
        const x = col * dayWidth;
        const label = monthLabel(date, i === 0 || date.slice(5, 7) === '01');
        const w = ctx.measureText(label).width;
        if (x < labelEnd + 6 || x + w > width) return;
        ctx.fillStyle = color('--soft');
        ctx.fillText(label, x, top);
        labelEnd = x + w;
      });

      let laneTop = bars;
      for (let t = 0; t < lanes; t++) {
        const laneH = tallest[t] * scale;
        ctx.fillStyle = color('--plate');
        ctx.fillRect(0, laneTop, snap(row.length * dayWidth), laneH);
        row.forEach((i, col) => {
          const track = plan.days[i].tracks[t];
          if (!track?.length) return;
          const x = snap(col * dayWidth);
          const w = Math.max(1 / dpr, snap((col + 1) * dayWidth) - x - gap);
          // Edges land on real pixels, or a day that crosses into a new book
          // shows a hairline between the two.
          const floor = laneTop + laneH;
          let minutes = 0;
          let y = snap(floor);
          let fill = '';
          for (const reading of track) {
            minutes += reading.chars / pace;
            const next = snap(floor - minutes * scale);
            fill = getBookColor(reading.book);
            ctx.globalAlpha = today && !reading.done ? 0.32 : 1;
            ctx.fillStyle = fill;
            ctx.fillRect(x, next, w, y - next);
            y = next;
          }
          // The two prophet purples are hard to see on dark: cap them with
          // the same lighter edge the app gives their text.
          const edge = theme === 'dark' ? outlineColorFor(fill) : '';
          if (edge) {
            ctx.fillStyle = edge;
            ctx.fillRect(x, y, w, 1.5);
          }
          ctx.globalAlpha = 1;
        });
        laneTop += laneH + LANE_GAP;
      }

      row.forEach((i, col) => {
        if (plan.days[i].date !== today) return;
        ctx.fillStyle = color('--ink');
        const x = (col + 0.5) * dayWidth;
        ctx.beginPath();
        ctx.moveTo(x - 4, bars - 6);
        ctx.lineTo(x + 4, bars - 6);
        ctx.lineTo(x, bars - 1);
        ctx.fill();
      });
      const col = row.indexOf(picked);
      if (col >= 0) {
        const w = Math.max(dayWidth, 3);
        const x = Math.min(width - w - 1, Math.max(1, (col + 0.5) * dayWidth - w / 2));
        ctx.strokeStyle = color('--ink');
        ctx.lineWidth = 2;
        ctx.strokeRect(x, bars - 1, w, barsH + 2);
      }
    });
  }

  // Everything the drawing reads, named so a change to any of it redraws.
  // The theme's colors only reach the canvas once the page has them, so it waits a frame.
  let frame = 0;
  $: if (ready) {
    void [plan, pace, picked, layout, theme, today, width];
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  onMount(() => {
    ready = true;
    return () => cancelAnimationFrame(frame);
  });

  function dayAt(event: PointerEvent): number {
    const box = canvas.getBoundingClientRect();
    const row = rows[Math.min(rows.length - 1, Math.max(0, Math.floor((event.clientY - box.top) / rowHeight)))];
    const col = Math.floor((event.clientX - box.left) / dayWidth);
    return row[Math.min(row.length - 1, Math.max(0, col))];
  }
  function down(event: PointerEvent) {
    canvas.setPointerCapture(event.pointerId);
    onPick(dayAt(event));
  }
  function move(event: PointerEvent) {
    if (canvas.hasPointerCapture(event.pointerId)) onPick(dayAt(event));
  }
  function key(event: KeyboardEvent) {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -30, PageUp: 30, Home: -Infinity, End: Infinity };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onPick(Math.min(plan.days.length - 1, Math.max(0, picked + step)));
  }
  $: shown = plan.days[picked];
  $: spoken = shown
    ? `${longDate(shown.date)}: ${joinReadings(shown.tracks.flat()).map((p) => `${p.book} ${p.startChapter}`).join(', ') || 'nothing'}`
    : '';
</script>

<div bind:clientWidth={width}>
  <canvas
    bind:this={canvas}
    tabindex="0"
    role="slider"
    aria-label="Day of the plan"
    aria-valuemin={1}
    aria-valuemax={plan.days.length}
    aria-valuenow={picked + 1}
    aria-valuetext={spoken}
    on:pointerdown={down}
    on:pointermove={move}
    on:keydown={key}
  ></canvas>
</div>

<style>
  canvas { display: block; width: 100%; touch-action: pan-y; cursor: pointer; border-radius: 4px; }
</style>

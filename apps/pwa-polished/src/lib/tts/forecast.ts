/**
 * When is it safe to start reading?
 *
 * The voice makes speech a piece at a time while earlier pieces play. Playback
 * runs dry if a piece is still being made when the audio before it has been
 * used up. This looks ahead over every piece still to be made and answers how
 * much making has to happen first so that never happens.
 *
 * One rule covers both kinds of phone. Where the voice is faster than playback
 * it comes to "enough to cover making the next piece". Where it is slower it
 * comes to banking the share of the reading the voice would fall behind by.
 *
 * Pure arithmetic: no audio, no stores, no clock.
 */

export interface PieceAhead {
  /** Silence before it, in seconds. Costs nothing to make. */
  gap: number;
  /** How long it speaks for, in seconds. */
  seconds: number;
  /** Seconds of speech made per second of work. Infinity when it is already made. */
  speed: number;
}

/** Spare time kept in hand: every piece is assumed to take this much longer than measured. */
export const MAKING_MARGIN = 1.2;

/**
 * Seconds of making still needed before playback can start and not stop. 0
 * means start now.
 *
 * `ready` is the audio already made and not yet played, `minSeconds` the least
 * to have in hand whatever the forecast says.
 */
export function makingBeforeStart(
  ready: number,
  pieces: PieceAhead[],
  playbackRate: number,
  minSeconds = 0
): number {
  const n = pieces.length;
  // Totals after the first k pieces: the work they take, the audio in hand.
  const work = new Float64Array(n + 1);
  const audio = new Float64Array(n + 1);
  audio[0] = ready;
  for (let i = 0; i < n; i++) {
    work[i + 1] = work[i] + pieces[i].seconds / pieces[i].speed;
    audio[i + 1] = audio[i] + pieces[i].gap + pieces[i].seconds;
  }

  // Starting after k pieces, piece j is ready work[j] - work[k] later, and the
  // audio before it lasts audio[j - 1] / playbackRate. Walk back from "make it
  // all first", which always works, for as long as every later piece is in time.
  const perSecond = Math.max(0.1, playbackRate) * MAKING_MARGIN;
  let start = n;
  let latest = -Infinity;
  for (let k = n - 1; k >= 0; k--) {
    latest = Math.max(latest, work[k + 1] - audio[k] / perSecond);
    if (work[k] < latest) break;
    start = k;
  }
  while (start < n && audio[start] < minSeconds) start++;
  return work[start];
}

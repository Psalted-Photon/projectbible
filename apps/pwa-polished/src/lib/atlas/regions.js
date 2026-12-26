/**
 * What a single region is drawn from: which era's outline, which part of that
 * outline is its edge, and which lands sit around it.
 *
 * No drawing and no Leaflet here, so a script can run the same rules over the
 * built pack. region-overlay.js does the drawing.
 */
import { pointInGeometry } from './geometry.js';
import { eraForBook } from './reading.js';

const KM_PER_DEGREE = 111;

const polysOf = (g) => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(a / 2);
}

/**
 * The one edge to draw for a region.
 *
 * Some regions are nested confidence rings rather than an outline, and the
 * outermost is only the 10% line. The edge is the first ring past the outer
 * third, which is where the town test starts to count a town as inside.
 */
export function outlineOf(feature) {
  if (!feature.properties?.bands) return feature.geometry;
  const rings = polysOf(feature.geometry).slice().sort((a, b) => ringArea(b[0]) - ringArea(a[0]));
  if (!rings.length) return feature.geometry;
  return { type: 'Polygon', coordinates: rings[Math.floor(rings.length / 3)] };
}

/**
 * Whether a region's edge is a rough guess, and so drawn dashed.
 *
 * Interactive Bible Map grades its own outlines. OpenBible's regions are all
 * approximate; only its islands follow a real coast.
 */
export function isRough(feature) {
  const p = feature.properties ?? {};
  if (p.source === 'ibm') return p.certainty === 'low';
  return p.kind !== 'island';
}

/**
 * The eras to look for a region in, best first, as positions in `eras`.
 *
 * It starts from the era the map was asked to show, or the era of the book
 * being read. Job is in no era's list, so it starts from the patriarchs. After
 * that come other eras naming the same book, then whichever is closest in time.
 */
export function eraOrder(eras, book, fixed = null) {
  const named = book ? eras.indexOf(eraForBook(eras, book)) : -1;
  const first = fixed ?? Math.max(0, named);
  const sameBook = (era) => {
    try {
      return JSON.parse(era.books || '[]').includes(book);
    } catch {
      return false;
    }
  };
  return eras
    .map((era, i) => ({ i, rank: i === first ? -1 : Math.abs(i - first) + (sameBook(era) ? 0 : 100) }))
    .sort((a, b) => a.rank - b.rank)
    .map((e) => e.i);
}

/** A circle of `metres` around a point, as a polygon. */
export function circleGeometry([lon, lat], metres, points = 48) {
  const dLat = metres / 1000 / KM_PER_DEGREE;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const ring = [];
  for (let i = 0; i <= points; i++) {
    const a = (i / points) * 2 * Math.PI;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

/** [west, south, east, north] */
function boxOf(geometry) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const poly of polysOf(geometry)) {
    for (const [x, y] of poly[0] ?? []) {
      if (x < w) w = x;
      if (x > e) e = x;
      if (y < s) s = y;
      if (y > n) n = y;
    }
  }
  return [w, s, e, n];
}

/** How much of `a` lies inside `b`, 0 to 1, by sampling a grid across `a`. */
function shareInside(a, boxA, b) {
  const N = 16;
  let inA = 0;
  let inBoth = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const pt = [
        boxA[0] + ((i + 0.5) / N) * (boxA[2] - boxA[0]),
        boxA[1] + ((j + 0.5) / N) * (boxA[3] - boxA[1]),
      ];
      if (!pointInGeometry(pt, a)) continue;
      inA++;
      if (pointInGeometry(pt, b)) inBoth++;
    }
  }
  return inA ? inBoth / inA : 0;
}

/** Evenly spaced points along every outer edge, so a six-point outline compares fairly. */
function edgePoints(geometry, count = 160) {
  const rings = polysOf(geometry).map((p) => p[0] ?? []);
  let total = 0;
  for (const r of rings) for (let i = 1; i < r.length; i++) total += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]);
  const step = total / count || 1;
  const out = [];
  for (const r of rings) {
    for (let i = 1; i < r.length; i++) {
      const [x0, y0] = r[i - 1];
      const [x1, y1] = r[i];
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let k = 0; k < n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
    }
  }
  // A detailed coast has more corners than samples; thin it back to about `count`.
  const every = Math.max(1, Math.floor(out.length / count));
  return out.filter((_, i) => i % every === 0);
}

/** The smallest distance between two sets of edge points, in kilometers. */
function gapKm(a, b) {
  let best = Infinity;
  for (const [x0, y0] of a) {
    const k = Math.cos((y0 * Math.PI) / 180);
    for (const [x1, y1] of b) best = Math.min(best, Math.hypot((x1 - x0) * k, y1 - y0));
  }
  return best * KM_PER_DEGREE;
}

/** Few enough that the names around a region can all be read. */
const MAX_NEIGHBOURS = 6;
/** The Bible's "the East" and so on are directions, not a land next door. */
const DIRECTIONS = new Set(['East', 'North', 'South']);

/**
 * The lands around a region, nearest first.
 *
 * `target` is the edge being drawn and `features` everything its era has.
 * `landOf(feature)` gives the land's name and place id, or null for a sea, a
 * valley or a town, which are no use for saying where a region sits.
 *
 * A land counts when its edge comes near the region's. One lying over the same
 * ground does not (Canaan over Galilee), unless it has a real border of its
 * own: Judea around Idumea is exactly what the reader needs to see. It is still
 * used when there is next to nothing else, or Goshen would sit in an unnamed
 * blank instead of in Egypt.
 */
export function neighboursOf(target, targetFeature, features, landOf) {
  const box = boxOf(target);
  const midLat = ((box[1] + box[3]) / 2) * (Math.PI / 180);
  const size = Math.hypot((box[2] - box[0]) * Math.cos(midLat), box[3] - box[1]) * KM_PER_DEGREE;
  const reach = Math.min(200, Math.max(25, size * 0.15));
  const edge = edgePoints(target);

  const near = [];
  const around = [];
  for (const feature of features) {
    if (feature === targetFeature) continue;
    const land = landOf(feature);
    if (!land || DIRECTIONS.has(land.name)) continue;

    const geometry = outlineOf(feature);
    const other = boxOf(geometry);
    const pad = (reach * 1.5) / KM_PER_DEGREE;
    if (other[0] > box[2] + pad || other[2] < box[0] - pad || other[1] > box[3] + pad || other[3] < box[1] - pad) continue;

    const rough = isRough(feature);
    // A land inside this one would be a border drawn across its middle.
    if (shareInside(geometry, other, target) > 0.5) continue;
    const covers = shareInside(target, box, geometry);
    const gap = covers > 0 ? 0 : gapKm(edge, edgePoints(geometry));
    if (gap > reach) continue;
    const found = { ...land, geometry, box: other, rough, gap, verses: feature.properties.verses ?? 0, source: feature.properties.source ?? 'openbible' };
    (covers > 0.5 && rough ? around : near).push(found);
  }

  // Nearest first. Among those touching, a known border before a guess, or
  // Canaan would take Samaria's place beside Judea; then the ones named most.
  near.sort((a, b) => Math.round(a.gap / 10) - Math.round(b.gap / 10) || Number(a.rough) - Number(b.rough) || b.verses - a.verses);
  const span = (n) => (n.box[2] - n.box[0]) * (n.box[3] - n.box[1]);
  around.sort((a, b) => span(a) - span(b));

  const kept = [];
  const keep = (n) => {
    // Two names for the same ground would letter over each other.
    if (kept.some((k) => shareInside(n.geometry, n.box, k.geometry) > 0.5 || shareInside(k.geometry, k.box, n.geometry) > 0.5)) return;
    kept.push(n);
  };
  for (const n of near) if (kept.length < MAX_NEIGHBOURS) keep(n);
  if (kept.length < 2 && around.length) keep(around[0]);
  return kept;
}

/** "Judea 1" as it is lettered: the number only tells two places apart. */
export const landName = (id) => id.replace(/\s+\d+$/, '');

/**
 * The land an outline stands for in one era: its best-known name, and that
 * place's id.
 *
 * One outline can stand for several places, and it is labeled with whichever
 * came first in the list: Babylonia's says "Cush". The place the era's own
 * books mention most is the name a reader knows it by.
 */
export function landNamer(era, placeById) {
  let books;
  try {
    books = new Set(JSON.parse(era.books || '[]'));
  } catch {
    books = new Set();
  }
  return (feature) => {
    let best = null;
    for (const id of feature.properties?.places ?? []) {
      const place = placeById(id);
      if (!place || (place.t !== 'region' && place.t !== 'island')) continue;
      const verses = place.v.filter(([, osis]) => books.has(osis.split('.')[0])).length;
      if (!best || verses > best.count) best = { id, count: verses };
    }
    return best && { name: landName(best.id), id: best.id };
  };
}

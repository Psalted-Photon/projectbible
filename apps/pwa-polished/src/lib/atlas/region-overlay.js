/**
 * One region, drawn as the area it was rather than as a pin.
 *
 * The region sent to the map is filled and given a border; the lands around it
 * get a faint outline and a name, so it can be seen where it sits. A region
 * known only as "about 50 km around Mount Sinai" has no border to draw, so it
 * gets a soft glow and its name.
 *
 * Matching is by place id throughout, never by name: the pack lists on each
 * outline the ids it stands for. A pack from before that list existed matches
 * nothing, and the caller goes back to dropping a pin.
 *
 * It works with the eras off, which is the usual case. With them on, the era
 * already draws and names every land, so only the region itself is added.
 */
import L from 'leaflet';
import { BaseOverlay, centroid, withAlpha } from './overlays.js';
import { pointInGeometry } from './geometry.js';
import { circleGeometry, isRough, landName, landNamer, neighboursOf, outlineOf } from './regions.js';

const PANE = 'region';
/** The region that was asked for is always this color, whichever land it is. */
const FILL = '#c8702c';
const INK = '#7c3e0e';
const NEIGHBOUR_INK = '#5c3f1c';
/** Under each line, so a border still shows on satellite tiles. */
const HALO = '#fff6df';
/** The glow is this many circles on top of each other, thinning outward. */
const GLOW_STEPS = 24;

export class RegionOverlay extends BaseOverlay {
  /**
   * @param {{ timeline: any, placeById: (id: string) => any }} options
   */
  constructor({ timeline, placeById }) {
    super({ id: 'region', title: '', colour: FILL });
    this.timeline = timeline;
    this.placeById = placeById;
    this.textFollowsOpacity = true;
    /** What is being shown; null until a region is sent. */
    this.region = null;
  }

  /** Nothing to list in the Layers panel until a region has been sent. */
  get hidden() { return !this.region; }

  /** With the eras on, the lands around it are already on the map. */
  get neighbours() {
    return this.timeline?.enabled ? [] : (this.region?.neighbours ?? []);
  }

  /**
   * Find a region's shape, trying the eras in the order given.
   *
   * Null when the pack has none, which is also how a pack from before outlines
   * carried place ids answers.
   */
  async find(id, order) {
    const { getJson, index } = this.host;
    const read = (ref) => getJson(ref.file).then((g) => g?.features ?? [], () => []);
    const holds = (f) => f.properties?.places?.includes(id);
    const regionLayer = (i) => (index.overlays[index.eras[i].id] ?? []).find((l) => l.kind === 'region');

    const softLayer = (index.overlays._always ?? []).find((l) => l.kind === 'region-soft');
    const soft = softLayer ? (await read(softLayer)).find(holds) : null;
    if (soft) {
      const layer = regionLayer(order[0]);
      return this.describe(id, order[0], soft, layer ? await read(layer) : []);
    }

    for (const i of order) {
      const layer = regionLayer(i);
      if (!layer) continue;
      const features = await read(layer);
      const feature = features.find(holds);
      if (feature) return this.describe(id, i, feature, features);
      // An old pack: no outline in it says what it stands for, so stop looking.
      if (features.length && !features.some((f) => f.properties?.places)) return null;
    }
    return null;
  }

  /** Everything drawing needs, worked out once. */
  describe(id, eraIndex, feature, features) {
    const era = this.host.index.eras[eraIndex];
    const radius = feature.properties.radius ?? null;
    const centre = radius ? feature.geometry.coordinates : null;
    const geometry = radius ? circleGeometry(centre, radius) : outlineOf(feature);
    return {
      id,
      name: landName(id),
      eraIndex,
      eraId: era.id,
      geometry,
      /** Set only for a region known as a center and a radius. */
      glow: radius ? { lat: centre[1], lon: centre[0], radius } : null,
      rough: isRough(feature),
      source: feature.properties.source ?? 'openbible',
      places: feature.properties.places,
      outlineName: feature.properties.name,
      neighbours: neighboursOf(geometry, feature, features, landNamer(era, this.placeById)),
    };
  }

  /** Take on a region from `find`, or null to let the last one go. */
  setRegion(region) {
    this.region = region;
    this.title = region?.name ?? '';
  }

  async mount() { this.draw(); }

  draw() {
    this.clear();
    if (!this.region) return;

    for (const n of this.neighbours) {
      this.outline(n.geometry, { color: HALO, weight: 3, opacity: 0.35, fill: false });
      this.outline(n.geometry, {
        color: NEIGHBOUR_INK, weight: 1.2, opacity: 0.55, fill: false, dashArray: n.rough ? '4 4' : null,
      });
    }

    const { geometry, glow, rough } = this.region;
    if (glow) {
      const style = { stroke: false, fill: true, fillColor: FILL, fillOpacity: 0.035 };
      for (let i = GLOW_STEPS; i > 0; i--) {
        this.add(L.circle([glow.lat, glow.lon], {
          pane: PANE, renderer: this.host.rendererFor(PANE), interactive: false,
          radius: (glow.radius * i) / GLOW_STEPS, ...style,
        }), style);
      }
    } else {
      this.outline(geometry, { color: HALO, weight: 5, opacity: 0.6, fill: true, fillColor: FILL, fillOpacity: 0.34 });
      this.outline(geometry, { color: INK, weight: 2.4, opacity: 1, fill: false, dashArray: rough ? '8 6' : null });
    }
    // A redraw starts at full strength, so the Layer dial is applied again.
    if (this.opacity < 1) this.applyOpacity();
  }

  outline(geometry, style) {
    this.add(L.geoJSON({ type: 'Feature', properties: {}, geometry }, {
      pane: PANE, renderer: this.host.rendererFor(PANE), interactive: false, style,
    }), style);
  }

  /**
   * The gazetteer dots this drawing stands in for. A region's dot is the pin
   * the area replaces, so it comes off the map while the area is on it. A town
   * sharing the outline keeps its dot.
   */
  get hiddenPlaces() {
    if (!this.enabled || !this.region) return null;
    const ids = [...this.region.places, ...this.neighbours.map((n) => n.id)];
    return new Set(ids.filter((id) => /^(region|island)$/.test(this.placeById(id)?.t ?? '')));
  }

  /** Names this drawing letters itself, lowercased, so no one else repeats them. */
  get ownNames() {
    if (!this.enabled || !this.region) return null;
    return new Set([this.region.name, this.region.outlineName, ...this.neighbours.map((n) => n.name)]
      .map((n) => n.toLowerCase()));
  }

  labelCandidates(_zoom, inView) {
    if (!this.region) return [];
    const { geometry, glow, name } = this.region;
    const out = [];
    const offer = (at, text, ink, priority, emphasis) => {
      if (!at || !inView(at[0], at[1])) return;
      out.push({
        lat: at[0], lon: at[1], text, kind: 'land', pane: 'overlay-labels', shape: 'area',
        priority, colour: withAlpha(ink, this.opacity), emphasis,
      });
    };
    offer(glow ? [glow.lat, glow.lon] : centroid(geometry), name, INK, 500, 'focus');
    // Above every town, since these few names are what place the region.
    for (const n of this.neighbours) offer(centroid(n.geometry), n.name, NEIGHBOUR_INK, 140, 'near');
    return out;
  }

  /**
   * The place an empty-ground tap means, or null. These lands have no dot to
   * tap while they are drawn, so the ground itself answers for them.
   */
  placeAt(latlng) {
    if (!this.enabled || !this.region) return null;
    const pt = [latlng.lng, latlng.lat];
    const { geometry, glow, id } = this.region;
    // Only the inner half of a glow can be seen clearly enough to aim at.
    const inside = glow
      ? L.latLng(glow.lat, glow.lon).distanceTo(latlng) <= glow.radius / 2
      : pointInGeometry(pt, geometry);
    if (inside) return this.placeById(id);
    const next = this.neighbours.find((n) => pointInGeometry(pt, n.geometry));
    return next ? this.placeById(next.id) : null;
  }

  /** The region and a little of what is around it. */
  get bounds() {
    if (!this.region) return null;
    return L.geoJSON({ type: 'Feature', properties: {}, geometry: this.region.geometry }).getBounds().pad(0.3);
  }

  /** Which sources the drawing owes a credit to. */
  get sourceKeys() {
    if (!this.enabled || !this.region) return [];
    const used = new Set([this.region.source, ...this.neighbours.map((n) => n.source)]);
    return [...used];
  }
}

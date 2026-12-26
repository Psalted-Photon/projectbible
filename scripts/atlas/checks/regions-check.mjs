#!/usr/bin/env node
/**
 * Do the regions hold the towns they should, and leave out the ones they shouldn't?
 *
 * Reads packs/atlas.sqlite, so it tests the simplified shapes the map draws.
 * Run it after any change to region-shapes.mjs or build-atlas-pack.mjs.
 *
 * A town on the shore can fall a few hundred metres outside a simplified
 * coastline, so a miss within SHORE_KM of the edge is reported but not failed.
 *
 * OpenBible's shapes are nested confidence rings, and the outermost is its 10%
 * line, not a border. A town that only the outer third of the rings reach is
 * reported as faint; one any deeper is a failure.
 *
 * It ends with every region in the place list that has no shape, and every land
 * drawn that no town here tests, so neither gap is silent.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SHORE_KM = 5;

/** lat, lon */
const TOWNS = {
  Jerusalem: [31.778, 35.235], Bethlehem: [31.705, 35.202], Hebron: [31.532, 35.095],
  Jericho: [31.87, 35.444], Beersheba: [31.245, 34.791], Joppa: [32.053, 34.75],
  Gaza: [31.504, 34.464], Ashkelon: [31.664, 34.547], Ashdod: [31.754, 34.661],
  Samaria: [32.276, 35.19], Sychar: [32.213, 35.282], Nazareth: [32.702, 35.297],
  Capernaum: [32.881, 35.575], Cana: [32.82, 35.34], Tyre: [33.27, 35.2], Sidon: [33.56, 35.37],
  Damascus: [33.511, 36.306], Antioch: [36.2, 36.16], Gadara: [32.65, 35.68], Gerasa: [32.28, 35.89],
  Rabbah: [31.955, 35.934], Heshbon: [31.80, 35.81], Dibon: [31.50, 35.78], 'Kir-hareseth': [31.18, 35.70],
  Bozrah: [30.74, 35.605], Petra: [30.329, 35.444], Bostra: [32.518, 36.48],
  'Ramoth-gilead': [32.53, 36.02], Ashtaroth: [32.80, 36.02],
  Tarsus: [36.917, 34.895], Ephesus: [37.939, 27.341], Smyrna: [38.419, 27.143], Pergamum: [39.132, 27.184],
  Sardis: [38.488, 28.04], Laodicea: [37.836, 29.108], Colossae: [37.786, 29.26], Troas: [39.752, 26.159],
  Assos: [39.49, 26.337], 'Pisidian Antioch': [38.306, 31.189], Iconium: [37.872, 32.485],
  Lystra: [37.60, 32.34], Derbe: [37.35, 33.36], Perga: [36.961, 30.854], Attalia: [36.885, 30.70],
  Myra: [36.259, 29.985], Patara: [36.26, 29.314], Nicomedia: [40.765, 29.92], Nicaea: [40.429, 29.72],
  Amisus: [41.29, 36.33], Caesarea_Mazaca: [38.72, 35.49], Ancyra: [39.933, 32.86],
  Philippi: [41.013, 24.287], Thessalonica: [40.64, 22.944], Berea: [40.52, 22.20],
  Athens: [37.984, 23.727], Corinth: [37.906, 22.879], Rome: [41.89, 12.486], Puteoli: [40.82, 14.12],
  Salona: [43.54, 16.48], Cyrene: [32.825, 21.858], Gortyn: [35.06, 24.95],
  Salamis: [35.18, 33.90], Paphos: [34.757, 32.41], Memphis: [29.85, 31.25], Thebes: [25.70, 32.64],
  Haran: [36.865, 39.03], Babylon: [32.54, 44.42], Nineveh: [36.36, 43.15], Asshur: [35.457, 43.26],
  Susa: [32.19, 48.257], Ecbatana: [34.80, 48.52], Persepolis: [29.935, 52.89],
};

/** place id, eras (null for every era that draws it), towns inside, towns outside */
const EXPECT = [
  ['Judea 1', null, ['Jerusalem', 'Bethlehem', 'Hebron', 'Jericho', 'Beersheba', 'Joppa'], ['Samaria', 'Sychar', 'Nazareth', 'Capernaum', 'Rabbah', 'Tyre']],
  ['Judea 2', null, ['Jerusalem', 'Bethlehem', 'Jericho'], ['Samaria', 'Nazareth', 'Gaza', 'Beersheba']],
  ['Samaria 2', null, ['Samaria', 'Sychar'], ['Jerusalem', 'Nazareth', 'Capernaum', 'Jericho']],
  ['Galilee 1', null, ['Nazareth', 'Capernaum', 'Cana'], ['Samaria', 'Jerusalem', 'Tyre', 'Damascus']],
  ['Idumea', null, ['Hebron'], ['Jerusalem', 'Bethlehem', 'Samaria']],
  ['Syria 2', null, ['Antioch', 'Damascus', 'Tyre', 'Sidon'], ['Jerusalem', 'Nazareth', 'Tarsus', 'Petra']],
  ['Syria 1', null, ['Damascus'], ['Jerusalem', 'Babylon', 'Rabbah']],
  ['Phoenicia', null, ['Tyre', 'Sidon'], ['Damascus', 'Jerusalem', 'Nazareth']],
  ['Decapolis', null, ['Gadara', 'Gerasa'], ['Jerusalem', 'Nazareth', 'Capernaum']],
  ['Arabia 2', null, ['Petra', 'Bostra'], ['Jerusalem', 'Damascus', 'Gadara']],
  ['Cilicia', null, ['Tarsus'], ['Antioch', 'Derbe', 'Iconium']],
  ['Cappadocia', null, ['Caesarea_Mazaca'], ['Iconium', 'Ancyra', 'Tarsus']],
  ['Galatia', null, ['Ancyra', 'Pisidian Antioch', 'Iconium', 'Lystra', 'Derbe'], ['Caesarea_Mazaca', 'Tarsus', 'Ephesus', 'Perga']],
  ['Lycaonia', null, ['Lystra', 'Derbe'], ['Perga', 'Tarsus', 'Pisidian Antioch']],
  ['Pisidia', null, ['Pisidian Antioch'], ['Iconium', 'Lystra', 'Ephesus']],
  ['Phrygia', null, ['Laodicea', 'Colossae', 'Pisidian Antioch'], ['Ephesus', 'Lystra', 'Perga', 'Ancyra']],
  ['Mysia', null, ['Pergamum', 'Troas', 'Assos'], ['Smyrna', 'Ephesus', 'Nicaea']],
  ['Asia', null, ['Ephesus', 'Smyrna', 'Pergamum', 'Sardis', 'Laodicea', 'Troas'], ['Pisidian Antioch', 'Perga', 'Nicaea', 'Philippi']],
  ['Pamphylia', null, ['Perga', 'Attalia'], ['Pisidian Antioch', 'Myra', 'Iconium']],
  ['Lycia', null, ['Myra', 'Patara'], ['Perga', 'Attalia', 'Ephesus']],
  ['Bithynia', null, ['Nicomedia', 'Nicaea'], ['Ancyra', 'Troas', 'Ephesus']],
  ['Pontus', null, ['Amisus'], ['Caesarea_Mazaca', 'Ancyra', 'Nicaea']],
  ['Macedonia', null, ['Philippi', 'Thessalonica', 'Berea'], ['Athens', 'Corinth', 'Troas']],
  ['Achaia', null, ['Athens', 'Corinth'], ['Berea', 'Thessalonica', 'Ephesus']],
  ['Greece', null, ['Athens', 'Corinth'], ['Rome', 'Ephesus']],
  ['Illyricum', null, ['Salona'], ['Rome', 'Thessalonica']],
  ['Dalmatia', null, ['Salona'], ['Rome', 'Thessalonica']],
  ['Italy', null, ['Rome', 'Puteoli'], ['Salona', 'Athens']],
  ['Libya', ['herod', 'apostolic'], ['Cyrene'], ['Memphis']],
  ['Crete', null, ['Gortyn'], ['Corinth']],
  ['Cyprus', null, ['Salamis', 'Paphos'], ['Tarsus']],
  ['Egypt', null, ['Memphis', 'Thebes'], ['Jerusalem', 'Gaza', 'Cyrene']],
  ['Mesopotamia', null, ['Haran'], ['Damascus', 'Antioch', 'Susa']],
  ['Media', null, ['Ecbatana'], ['Nineveh', 'Babylon', 'Persepolis', 'Caesarea_Mazaca']],
  ['Assyria', null, ['Nineveh', 'Asshur'], ['Babylon', 'Damascus', 'Susa']],
  ['Babylonia', null, ['Babylon'], ['Nineveh', 'Susa', 'Damascus']],
  ['Chaldea', null, [], ['Nineveh', 'Damascus', 'Ecbatana']],
  ['Elam', null, ['Susa'], ['Babylon', 'Nineveh', 'Ecbatana']],
  ['Moab 1', null, ['Dibon', 'Kir-hareseth'], ['Jerusalem', 'Rabbah', 'Petra']],
  ['Ammon', null, ['Rabbah'], ['Jerusalem', 'Kir-hareseth', 'Damascus']],
  ['Edom', null, ['Bozrah', 'Petra'], ['Jerusalem', 'Rabbah', 'Hebron']],
  ['Philistia', null, ['Gaza', 'Ashkelon', 'Ashdod'], ['Jerusalem', 'Hebron', 'Samaria']],
  ['Gilead 1', null, [], ['Jerusalem', 'Samaria', 'Damascus', 'Kir-hareseth']],
  ['Bashan', null, ['Ashtaroth'], ['Jerusalem', 'Rabbah', 'Tyre']],
  ['Canaan', null, ['Jerusalem', 'Hebron', 'Samaria'], ['Petra', 'Memphis', 'Nineveh']],
  ['Negeb', null, ['Beersheba'], ['Jerusalem', 'Samaria', 'Petra']],
];

const inRing = (x, y, r) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
const holds = (g, [lat, lon]) =>
  polysOf(g).some((p) => inRing(lon, lat, p[0]) && !p.slice(1).some((h) => inRing(lon, lat, h)));
function edgeKm(g, [lat, lon]) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  let best = Infinity;
  for (const p of polysOf(g)) for (const r of p) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - lon) * kx, ay = (r[i - 1][1] - lat) * ky;
    const dx = (r[i][0] - lon) * kx - ax, dy = (r[i][1] - lat) * ky - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

const db = new Database(path.join(ROOT, 'packs/atlas.sqlite'), { readonly: true });
const eras = db.prepare("SELECT era_id, geojson FROM atlas_layers WHERE kind='region'").all()
  .map((r) => ({ id: r.era_id, features: JSON.parse(r.geojson).features }));
const softRow = db.prepare("SELECT geojson FROM atlas_layers WHERE kind='region-soft'").get();
const soft = new Set((softRow ? JSON.parse(softRow.geojson).features : []).flatMap((f) => f.properties.places));

let failed = 0, near = 0, faint = 0, checks = 0;
const seen = new Set(), tested = new Set();
for (const [id, only, inside, outside] of EXPECT) {
  const hits = eras.filter((e) => !only || only.includes(e.id))
    .flatMap((e) => e.features.filter((f) => f.properties.places?.includes(id)).map((f) => ({ era: e.id, f })));
  if (!hits.length) { failed++; console.log(`  FAIL  ${id}: no era draws it`); continue; }
  for (const { era, f } of hits) {
    tested.add(f.properties.places.join());
    // The same outline in another era is the same answer.
    const key = id + JSON.stringify(f.geometry);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [towns, want] of [[inside, true], [outside, false]]) for (const town of towns) {
      checks++;
      if (holds(f.geometry, TOWNS[town]) === want) continue;
      const what = `${id} (${era}) ${want ? 'misses' : 'wrongly holds'} ${town}`;
      const km = edgeKm(f.geometry, TOWNS[town]);
      if (km <= SHORE_KM) { near++; console.log(`  edge  ${what}, by ${km.toFixed(1)} km`); continue; }
      const rings = polysOf(f.geometry);
      const deep = rings.filter((p) => inRing(TOWNS[town][1], TOWNS[town][0], p[0])).length;
      if (!want && f.properties.bands && deep <= rings.length / 3) {
        faint++;
        console.log(`  faint ${what}, ${deep} of ${rings.length} rings`);
        continue;
      }
      failed++;
      console.log(`  FAIL  ${what}, by ${km.toFixed(0)} km (${f.properties.source ?? 'openbible'})`);
    }
  }
}
console.log(`\n${checks} checks, ${failed} failed, ${near} within ${SHORE_KM} km of the edge, ${faint} only in the faint outer rings`);

const drawn = new Set(eras.flatMap((e) => e.features.flatMap((f) => f.properties.places ?? [])));
const isbe = new Database(path.join(ROOT, 'packs/isbe.sqlite'), { readonly: true });
const regions = isbe.prepare("SELECT place_id id, verse_count n FROM places WHERE type='region' ORDER BY verse_count DESC").all();
const sum = (l) => l.reduce((t, r) => t + (r.n ?? 0), 0);
const shaped = regions.filter((r) => drawn.has(r.id));
const none = regions.filter((r) => !drawn.has(r.id) && !soft.has(r.id));
console.log(`regions: ${shaped.length} of ${regions.length} have a shape (${((100 * sum(shaped)) / sum(regions)).toFixed(1)}% of mentions), ` +
  `${regions.filter((r) => !drawn.has(r.id) && soft.has(r.id)).length} only a circle, ${none.length} neither: ${none.map((r) => r.id).join(', ')}`);
const untested = new Set(eras.flatMap((e) => e.features.filter((f) => f.properties.kind === 'region' && !tested.has(f.properties.places?.join())).map((f) => f.properties.name)));
console.log(`regions drawn but not tested by any town: ${[...untested].join(', ')}`);
if (failed) process.exit(1);

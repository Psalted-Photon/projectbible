/**
 * Which regions are drawn from Interactive Bible Map instead of OpenBible.
 *
 * OpenBible stays the base. A region is listed here only where the other shape
 * did better against towns whose region is not in doubt
 * (checks/regions-check.mjs). OpenBible's Judea, for one, is a thirteen-point
 * outline that also covers Samaria, Nazareth and Capernaum.
 *
 * Tried and left alone, because OpenBible's shape is the better one:
 *   islands (Crete, Cyprus, Malta, Rhodes, Cos, Chios, Samos)  more detailed
 *   Pisidia   the other outline leaves out Pisidian Antioch (Acts 13:14)
 *   Italy     the other outline misses Puteoli (Acts 28:13)
 *   Egypt     no better for the places the New Testament names
 *
 * `id` is OpenBible's own id for the place, which is also the place id in the
 * encyclopedia pack, so nothing here is matched by spelling. "Judea 2" is the
 * Persian province in Ezra and keeps its own, smaller shape.
 *
 * `eras` limits a shape to the eras it is true for. Galilee, Libya and
 * Mesopotamia are named in both Testaments and these are first-century borders.
 */

const NT = ['herod', 'apostolic'];

export const REGION_SHAPES = [
  // Josephus counts Idumea as part of Judea, and so does this outline.
  { id: 'Judea 1', file: 'region-outlines', shape: 'judea' },
  { id: 'Samaria 2', file: 'region-outlines', shape: 'samaria' },
  { id: 'Galilee 1', file: 'region-outlines', shape: 'galilee', eras: NT },
  { id: 'Libya', file: 'region-outlines', shape: 'libya', eras: NT },
  { id: 'Mesopotamia', file: 'region-outlines', shape: 'mesopotamia', eras: NT },
  { id: 'Media', file: 'region-outlines', shape: 'media' },
  { id: 'Pontus', file: 'region-outlines', shape: 'pontus' },
  { id: 'Lycaonia', file: 'region-outlines', shape: 'lycaonia' },
  { id: 'Mysia', file: 'region-outlines', shape: 'mysia' },
  { id: 'Phrygia', file: 'region-outlines', shape: 'phrygia' },

  { id: 'Syria 2', file: 'ancient-areas', shape: 'syria' },
  { id: 'Arabia 2', file: 'ancient-areas', shape: 'arabia' },
  { id: 'Cilicia', file: 'ancient-areas', shape: 'cilicia' },
  { id: 'Cappadocia', file: 'ancient-areas', shape: 'cappadocia' },
  { id: 'Galatia', file: 'ancient-areas', shape: 'galatia' },
  { id: 'Pamphylia', file: 'ancient-areas', shape: 'pamphylia' },
  { id: 'Lycia', file: 'ancient-areas', shape: 'lycia' },
  { id: 'Bithynia', file: 'ancient-areas', shape: 'bithynia' },
  { id: 'Asia', file: 'ancient-areas', shape: 'asia' },
  { id: 'Achaia', file: 'ancient-areas', shape: 'achaia' },
  { id: 'Macedonia', file: 'ancient-areas', shape: 'macedonia' },
  { id: 'Illyricum', file: 'ancient-areas', shape: 'illyricum' },
];

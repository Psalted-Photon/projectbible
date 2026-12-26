#!/usr/bin/env node
/**
 * Generate Pack Manifest
 * 
 * Creates manifest.json with SHA-256 hashes and metadata for all consolidated packs.
 * This manifest is used by the app to:
 * - Discover available packs
 * - Verify download integrity
 * - Check version compatibility
 * - Resolve dependencies
 */

import { createHash } from 'crypto';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..');

const PACKS_DIR = join(repoRoot, 'packs/consolidated');
const OUTPUT_PATH = join(PACKS_DIR, 'manifest.json');

const PACK_CONFIGS = {
  'translations.sqlite': {
    id: 'translations',
    type: 'translation',
    name: 'English Translations Pack',
    description: 'KJV, WEB, BSB, LXX2012 English translations',
    dependencies: []
  },
  'ancient-languages.sqlite': {
    id: 'ancient-languages',
    type: 'translation',
    name: 'Ancient Languages Pack',
    description: 'Hebrew, Greek NT (Byzantine, TR), LXX with morphology',
    dependencies: []
  },
  'greek-critical.sqlite': {
    id: 'greek-critical',
    type: 'translation',
    name: 'Greek Critical Text',
    description: 'SBL Greek New Testament (SBLGNT) with morphology',
    dependencies: []
  },
  'lexical.sqlite': {
    id: 'lexical',
    type: 'lexicon',
    name: 'Lexical Resources Pack',
    description: "Strong's dictionaries + English wordlist/grammar",
    dependencies: []
  },
  'tsk-references.sqlite': {
    id: 'tsk-references',
    type: 'study',
    name: 'TSK References',
    description: 'Treasury of Scripture Knowledge — 47,800+ cross-reference entries by keyword, all 66 books',
    dependencies: []
  },
  'people.sqlite': {
    id: 'people-biblical-v1',
    type: 'people',
    name: 'Biblical Characters',
    description: "Every named person in the Bible: dates, places, family, name meaning, and verse appearances. License: CC BY-SA 4.0 — Theographic Bible Metadata; name meanings from Hitchcock's (public domain)",
    dependencies: []
  },
  'dictionary-en.sqlite': {
    id: 'dictionary-en',
    type: 'dictionary',
    name: 'English Dictionary Pack',
    description: 'English dictionary definitions and word data',
    dependencies: []
  },
  'commentaries.sqlite': {
    id: 'commentaries',
    type: 'study',
    name: 'Multi-Author Commentaries',
    description: 'Verse-by-verse Bible commentaries from multiple sources',
    dependencies: []
  },
  'encyclotopical.sqlite': {
    id: 'encyclotopical',
    type: 'encyclotopical',
    name: 'Encyclotopical',
    description:
      "ISBE Encyclopedia and Nave's Topical Bible — 9,380 scholarly articles on places, people, customs and doctrine, plus 5,322 topics indexing 100,000+ scripture references. Browse both A–Z, or tap a word in the reader. Public Domain (ISBE 1915; Nave's 1900s); place data CC BY 4.0 (OpenBible.info)",
    dependencies: []
  },
  'art.sqlite': {
    id: 'biblical-art',
    type: 'art',
    name: 'Biblical Art',
    description: 'Famous public-domain paintings tied to Bible scenes. Tap the in-text art icon to view. Images bundled for offline viewing. Source: Wikimedia Commons (public domain)',
    dependencies: []
  },
  // The Historical Map. Type 'study' because that is a type every shipped build
  // already accepts — see the note on the art shards below. What actually routes
  // the import is the pack's own metadata, which says 'atlas-map'.
  'atlas-map.sqlite': {
    id: 'atlas-map',
    type: 'study',
    name: 'Historical Map',
    description:
      'A drawn world map that works offline, sixteen eras of the biblical world from the patriarchs to the later Roman empire, every place Scripture names with its verses, seventeen journeys from the Exodus to the voyage to Rome, and 955 photographs. Sources: Natural Earth (public domain); Barrington Atlas / AWMC, Interactive Bible Map and OpenStreetMap (ODbL); Digital Atlas of the Roman Empire (CC BY-SA 3.0); OpenBible.info and GeoNames (CC BY 4.0); journey routes from United Bible Societies (Project MARBLE), drawn by Dr. Leen Ritmeyer (CC BY-SA 4.0)',
    dependencies: []
  },
  // Type 'study' for the same reason as the Historical Map above: an unknown type
  // takes the whole manifest down on older builds. The pack's own metadata says
  // 'devotionals', and that is what routes the import.
  'devotionals.sqlite': {
    id: 'devotionals',
    type: 'study',
    name: 'Devotionals',
    description:
      "Three classic daily devotionals: C. H. Spurgeon's Morning and Evening, Spurgeon's Faith's Checkbook, and Jonathan Bagster's Daily Light on the Daily Path. Public Domain (CrossWire SWORD modules; CCEL)",
    dependencies: []
  },
  // Type 'study' for the same reason again; the pack's metadata says 'timeline'.
  // Its own pack rather than part of Study Tools because Theographic is
  // share-alike.
  'timeline.sqlite': {
    id: 'timeline',
    type: 'study',
    name: 'Timeline',
    description:
      'The whole biblical story on one strip: about 400 events, the eras, every king of Judah and Israel, the prophets, the world powers, the years between the Testaments, lifespans from Adam to Joseph, and when each book was written. Modern conservative dating (Exodus 1446 BC). CC BY-SA 4.0 (Theographic Bible Metadata, Robert Rouse)',
    dependencies: []
  },
  // Type 'study' for the same reason again; the pack's metadata says
  // 'connections', and that is what routes the import. Its own pack rather than
  // part of Study Tools because it is OpenBible's votes, CC BY, and because the
  // Connections window is the only thing that reads it.
  'connections.sqlite': {
    id: 'connections',
    type: 'study',
    name: 'Connections',
    description:
      'Every cross-reference in Scripture — 344,799 links between verses, each with the votes readers gave it — drawn as one picture of how the whole Bible ties to itself. Cross references: OpenBible.info (CC BY)',
    dependencies: []
  },
  // The pack's own metadata says 'word-links', and that routes the import;
  // 'study' here because older builds reject a manifest type they don't know.
  'word-links.sqlite': {
    id: 'word-links',
    type: 'study',
    name: 'Word Links',
    description:
      'Which English words translate which Greek or Hebrew word, so a Strong’s verse list can mark the English. KJV, BSB, WEB and NET.',
    dependencies: []
  },
  'atlas-places.sqlite': {
    id: 'atlas-map-places',
    type: 'study',
    name: 'Historical Map place search',
    description: 'Place search index for the Historical Map pack.',
    dependencies: []
  }
};

// The map's drawn layers ship as numbered shards, discovered the same way the
// art images are, and for the same reason: sql.js holds a whole file in memory
// to open it. Absent from the Packs pane — they install with the map itself.
for (const filename of readdirSync(PACKS_DIR)
  .filter((f) => /^atlas-map-\d+\.sqlite$/.test(f))
  .sort()) {
  const part = filename.match(/(\d+)/)[1];
  PACK_CONFIGS[filename] = {
    id: `atlas-map-${part}`,
    type: 'study',
    name: `Historical Map geometry (part ${Number(part)})`,
    description: 'Drawn map layers for the Historical Map pack.',
    dependencies: []
  };
}

// The art pack ships its images as numbered shards rather than one file, so its
// entries are discovered rather than listed. Each shard is a real manifest entry
// so PackLoader can fetch and SHA-256 it like any other download; they are absent
// from the Packs pane, so they never appear as separately installable.
//
// The type must be one the schema already accepts (see validTypes in
// packages/core/src/schemas/PackManifest.ts). validateManifest rejects the whole
// manifest over a single unrecognized type, and older builds carry their own copy
// of that list -- so inventing a new type here takes every pack down on every
// device that has not updated yet, which is exactly what "art-images" did.
for (const filename of readdirSync(PACKS_DIR)
  .filter((f) => /^art-images-\d+\.sqlite$/.test(f))
  .sort()) {
  const part = filename.match(/(\d+)/)[1];
  PACK_CONFIGS[filename] = {
    id: `biblical-art-images-${part}`,
    type: 'art',
    name: `Biblical Art images (part ${Number(part)})`,
    description: 'Image data for the Biblical Art pack.',
    dependencies: []
  };
}

// Voice Control's model files, fetched by fetch-voice-models.mjs. They aren't
// sqlite packs: the app downloads them itself (lib/voice/voicePack.ts) into its
// own folder on the device, and the id prefix says which download each belongs
// to. Type 'study', a type every shipped build accepts, for the reason given on
// the art shards above; no build imports them, since none lists them.
const VOICE_FILES = {
  'voice-needle.js': 'voice-control-engine-js',
  'voice-needle.wasm': 'voice-control-engine-wasm',
  'voice-whistle.cact': 'voice-control-whistle',
  'voice-needle3.cact': 'voice-control-needle',
  'voice-punct.int8.onnx': 'voice-transcribe-punct',
  'voice-punct.vocab': 'voice-transcribe-vocab',
  'voice-vad.onnx': 'voice-transcribe-vad',
};
for (const [filename, id] of Object.entries(VOICE_FILES)) {
  PACK_CONFIGS[filename] = {
    id,
    type: 'study',
    name: id.startsWith('voice-control') ? 'Voice Control model file' : 'Transcribe add-on model file',
    description: 'Downloaded with Voice Control in Settings. Apache-2.0 (Cactus Whistle, Needle; sherpa-onnx punctuation) or MIT (Silero VAD).',
    dependencies: [],
  };
}

console.log('📝 Generating Pack Manifest...\n');

/**
 * Compute SHA-256 hash of a file
 */
function computeHash(filePath) {
  const buffer = readFileSync(filePath);
  const hash = createHash('sha256');
  hash.update(buffer);
  return hash.digest('hex');
}

/**
 * Get metadata from pack database
 */
function getPackMetadata(packPath) {
  const db = new Database(packPath, { readonly: true });
  
  try {
    const rows = db.prepare('SELECT key, value FROM metadata').all();
    const metadata = {};
    
    for (const { key, value } of rows) {
      metadata[key] = value;
    }
    
    return metadata;
  } catch (error) {
    console.warn(`⚠️  Could not read metadata from ${packPath}:`, error.message);
    return {};
  } finally {
    db.close();
  }
}

const manifest = {
  manifestVersion: '1.0.0',
  releaseTag: 'packs-v1.0.0',
  createdAt: new Date().toISOString(),
  packs: []
};

for (const [filename, config] of Object.entries(PACK_CONFIGS)) {
  const packPath = join(PACKS_DIR, filename);

  if (!existsSync(packPath)) {
    console.warn(`⚠️  Pack not found: ${filename} — its manifest entry will be DROPPED, breaking its downloads!`);
    continue;
  }
  
  console.log(`Processing ${filename}...`);
  
  // Get file stats
  const stats = statSync(packPath);
  const sizeBytes = stats.size;
  const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(2);
  
  // Compute SHA-256 hash
  console.log(`   Computing SHA-256...`);
  const sha256 = computeHash(packPath);
  
  // Get metadata from database (the voice model files aren't databases)
  const dbMetadata = filename.endsWith('.sqlite') ? getPackMetadata(packPath) : {};
  
  // Build pack entry
  // Every pack downloads through the /api/packs/ proxy to GitHub Releases
  const downloadUrl = `/api/packs/${filename}`;
  
  const packEntry = {
    id: config.id,
    type: config.type,
    name: config.name,
    description: config.description,
    version: dbMetadata.version || '1.0.0',
    schemaVersion: dbMetadata.schemaVersion || '1',
    minAppVersion: dbMetadata.minAppVersion || '1.0.0',
    
    size: sizeBytes,
    sizeMB: parseFloat(sizeMB),
    
    sha256: sha256,
    
    dependencies: config.dependencies,
    
    downloadUrl: downloadUrl,
    
    createdAt: dbMetadata.createdAt || new Date().toISOString()
  };
  
  manifest.packs.push(packEntry);
  
  console.log(`   ✅ ${sizeMB} MB, SHA-256: ${sha256.substring(0, 16)}...`);
}

// Sort packs by ID for consistency
manifest.packs.sort((a, b) => a.id.localeCompare(b.id));

// Write manifest
console.log(`\n📄 Writing manifest to ${OUTPUT_PATH}...`);
writeFileSync(OUTPUT_PATH, JSON.stringify(manifest, null, 2), 'utf8');

// Print summary
console.log('\n✅ Manifest generated successfully!\n');
console.log('📊 Summary:');
console.log(`   Packs: ${manifest.packs.length}`);
console.log(`   Total size: ${(manifest.packs.reduce((sum, p) => sum + p.size, 0) / (1024 * 1024 * 1024)).toFixed(2)} GB`);
console.log(`   Output: ${OUTPUT_PATH}`);

console.log('\n📋 Pack List:');
for (const pack of manifest.packs) {
  console.log(`   ${pack.id.padEnd(25)} ${pack.sizeMB.toFixed(2).padStart(10)} MB`);
}

console.log('\n💡 Next Steps:');
console.log('   1. Create GitHub Release: gh release create v1.0.0 --title "v1.0.0" --notes "Initial release"');
console.log('   2. Upload packs: gh release upload v1.0.0 packs/consolidated/*.sqlite');
console.log('   3. Verify download URLs are accessible');
console.log('   4. Update PACK_MANIFEST_URL in app config');
console.log('   5. Test pack downloads in production build');

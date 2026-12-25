import { defineConfig, defaultClientConditions } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'fs';
import { resolve } from 'path';
import { atlasSearch } from './vite-atlas-search';

// Plugin to copy the TTS runtime (onnxruntime + phonemizer WASM, ~30 MB) to /tts/.
// These are fetched lazily on first Read Aloud use and cached by the service
// worker's runtime route — deliberately NOT precached (see workbox config).
/**
 * Version of the onnxruntime that is actually being copied.
 *
 * The runtime's filenames are identical in every version - only the contents
 * change - and the service worker caches them CacheFirst. Without the version
 * in the cache key, upgrading leaves a device serving the old binary to the new
 * JavaScript, which breaks both speech engines with no clue as to why. That is
 * exactly what happened going 1.23.2 -> 1.29.
 */
function ortVersion(): string {
  for (const dir of [
    resolve(__dirname, 'node_modules/onnxruntime-web'),
    resolve(__dirname, '../../node_modules/onnxruntime-web'),
  ]) {
    const pkg = resolve(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        return JSON.parse(readFileSync(pkg, 'utf8')).version ?? 'unknown';
      } catch {
        return 'unknown';
      }
    }
  }
  return 'unknown';
}

function copyTtsRuntime() {
  const nm = resolve(__dirname, '../../node_modules');
  // Look in the app's own node_modules before the root one. Another dependency
  // pinning a different onnxruntime version pushes our copy down here, and
  // assuming the root path silently copies the wrong version — or nothing.
  // Probing for a file we actually need also catches a version whose layout
  // changed, rather than copying whatever happens to be there.
  const ortDist = [
    resolve(__dirname, 'node_modules/onnxruntime-web/dist'),
    resolve(nm, 'onnxruntime-web/dist'),
  ].find((d) => existsSync(resolve(d, 'ort-wasm-simd-threaded.wasm')));
  if (!ortDist) {
    throw new Error(
      'onnxruntime-web runtime not found. Expected ort-wasm-simd-threaded.wasm in ' +
        'apps/pwa-polished/node_modules or the root node_modules. Read Aloud would ' +
        'ship broken, so this fails the build rather than warning.'
    );
  }
  // onnxruntime renamed these after 1.18 and split the loader out into a
  // separate .mjs that sits beside each .wasm — both halves must be here or the
  // runtime cannot start. The plain build runs Piper on the processor; the jsep
  // build is the one that can use the graphics chip.
  const files = [
    [resolve(ortDist, 'ort-wasm-simd-threaded.wasm'), 'ort-wasm-simd-threaded.wasm'],
    [resolve(ortDist, 'ort-wasm-simd-threaded.mjs'), 'ort-wasm-simd-threaded.mjs'],
    [resolve(ortDist, 'ort-wasm-simd-threaded.jsep.wasm'), 'ort-wasm-simd-threaded.jsep.wasm'],
    [resolve(ortDist, 'ort-wasm-simd-threaded.jsep.mjs'), 'ort-wasm-simd-threaded.jsep.mjs'],
    [resolve(nm, '@diffusionstudio/piper-wasm/build/piper_phonemize.wasm'), 'piper_phonemize.wasm'],
    [resolve(nm, '@diffusionstudio/piper-wasm/build/piper_phonemize.data'), 'piper_phonemize.data'],
    // The ESM glue too, so voice-lab.html can phonemize with the very same
    // espeak the app uses. A standalone page in public/ cannot import from src/,
    // and a lab that guessed at pronunciation differently from the reader would
    // audition voices you never actually get to hear.
    [resolve(__dirname, 'src/lib/tts/vendor/piper-phonemize.js'), 'piper-phonemize.js'],
    // The runtime's own script, so name-lab-worker.js runs the same version the
    // app does, without a pinned copy of its own to fall out of step.
    [resolve(ortDist, 'ort.min.mjs'), 'ort.min.mjs'],
  ];

  function copyTo(targetDir: string, label: string) {
    if (!existsSync(targetDir)) {
      mkdirSync(targetDir, { recursive: true });
    }
    let copied = 0;
    for (const [src, name] of files) {
      if (!existsSync(src)) {
        console.warn(`⚠️  TTS runtime file missing: ${src}`);
        continue;
      }
      copyFileSync(src, resolve(targetDir, name));
      copied++;
    }
    if (copied > 0) console.log(`🔊 Copied ${copied} TTS runtime file(s) to ${label}`);
  }

  return {
    name: 'copy-tts-runtime',
    buildStart() {
      copyTo(resolve(__dirname, 'public/tts'), 'public/tts (dev)');
    },
    closeBundle() {
      copyTo(resolve(__dirname, 'dist/tts'), 'dist/tts');
    }
  };
}

// Plugin to copy polished packs (only in dev or when USE_BUNDLED_PACKS=true)
function copyPolishedPacks() {
  return {
    name: 'copy-polished-packs',
    buildStart() {
      // Skip in production builds
      const isProduction = process.env.NODE_ENV === 'production' || 
                          process.env.VERCEL || 
                          process.env.CI;
      const useBundled = process.env.VITE_USE_BUNDLED_PACKS === 'true';
      
      if (isProduction && !useBundled) {
        console.log('📦 Skipping polished packs in buildStart (production mode)');
        return;
      }
      
      // Copy to public folder for dev server
      const polishedPacksDir = resolve(__dirname, '../../packs/polished');
      const publicPacksDir = resolve(__dirname, 'public/packs');
      const consolidatedPacksDir = resolve(__dirname, '../../packs/consolidated');
      const publicConsolidatedDir = resolve(__dirname, 'public/packs/consolidated');
      
      if (!existsSync(polishedPacksDir)) {
        console.warn('⚠️  No polished packs directory found');
      }
      
      if (!existsSync(publicPacksDir)) {
        mkdirSync(publicPacksDir, { recursive: true });
      }
      if (!existsSync(publicConsolidatedDir)) {
        mkdirSync(publicConsolidatedDir, { recursive: true });
      }
      
      const files = existsSync(polishedPacksDir)
        ? readdirSync(polishedPacksDir).filter(f => f.endsWith('.sqlite'))
        : [];
      
      if (files.length === 0) {
        console.warn('⚠️  No packs in polished directory');
      }
      
      if (files.length > 0) {
        console.log('📦 Copying polished packs to public/ (dev mode):');
        files.forEach(file => {
          const src = resolve(polishedPacksDir, file);
          const dest = resolve(publicPacksDir, file);
          copyFileSync(src, dest);
          console.log(`   ✓ ${file}`);
        });
      }

      // Copy consolidated packs (for /packs/consolidated)
      if (existsSync(consolidatedPacksDir)) {
        const consolidatedFiles = readdirSync(consolidatedPacksDir).filter(f => f.endsWith('.sqlite'));
        if (consolidatedFiles.length > 0) {
          console.log('📦 Copying consolidated packs to public/ (dev mode):');
          consolidatedFiles.forEach(file => {
            const src = resolve(consolidatedPacksDir, file);
            const dest = resolve(publicConsolidatedDir, file);
            copyFileSync(src, dest);
            console.log(`   ✓ consolidated/${file}`);
          });
        }
      }
    },
    closeBundle() {
      // Skip in production builds (use GitHub Releases CDN instead)
      const isProduction = process.env.NODE_ENV === 'production' || 
                          process.env.VERCEL || 
                          process.env.CI;
      const useBundled = process.env.VITE_USE_BUNDLED_PACKS === 'true';
      
      if (isProduction && !useBundled) {
        console.log('\n📦 Skipping polished packs (will download from GitHub Releases)\n');
        return;
      }
      
      const polishedPacksDir = resolve(__dirname, '../../packs/polished');
      const targetDir = resolve(__dirname, 'dist/packs');
      const consolidatedPacksDir = resolve(__dirname, '../../packs/consolidated');
      const targetConsolidatedDir = resolve(__dirname, 'dist/packs/consolidated');
      
      if (!existsSync(polishedPacksDir)) {
        console.warn('⚠️  No polished packs directory found');
      }
      
      if (!existsSync(targetDir)) {
        mkdirSync(targetDir, { recursive: true });
      }
      if (!existsSync(targetConsolidatedDir)) {
        mkdirSync(targetConsolidatedDir, { recursive: true });
      }
      
      const files = existsSync(polishedPacksDir)
        ? readdirSync(polishedPacksDir).filter(f => f.endsWith('.sqlite'))
        : [];
      
      if (files.length === 0) {
        console.warn('⚠️  No packs in polished directory');
      }
      
      if (files.length > 0) {
        console.log('\n📦 Bundling polished packs (dev mode):');
        files.forEach(file => {
          const src = resolve(polishedPacksDir, file);
          const dest = resolve(targetDir, file);
          copyFileSync(src, dest);
          console.log(`   ✓ ${file}`);
        });
        console.log(`\n✨ Bundled ${files.length} pack(s)\n`);
      }

      // Bundle consolidated packs
      if (existsSync(consolidatedPacksDir)) {
        const consolidatedFiles = readdirSync(consolidatedPacksDir).filter(f => f.endsWith('.sqlite'));
        if (consolidatedFiles.length > 0) {
          console.log('\n📦 Bundling consolidated packs (dev mode):');
          consolidatedFiles.forEach(file => {
            const src = resolve(consolidatedPacksDir, file);
            const dest = resolve(targetConsolidatedDir, file);
            copyFileSync(src, dest);
            console.log(`   ✓ consolidated/${file}`);
          });
        }
      }
    }
  };
}

// ── The Android build ────────────────────────────────────────────────────────
//
// `npm run build:android` builds this same app with mode "android"
// (src/lib/platform.ts reads it as IS_ANDROID_APP). The web build is untouched;
// the Android one leaves out what only a website needs.

/**
 * A last service worker, for phones that ran an earlier build of the app.
 *
 * The Android app has no service worker: its files are inside the APK, and a
 * worker would only keep a second, older copy of them. But a phone that ran a
 * build from before this one still has the web build's worker, which answers
 * every launch from its own cache, so a new APK would keep opening the old
 * app. That worker checks /sw.js for a new version as the app opens. This one
 * empties the cache, removes itself and reloads the page onto the APK's own
 * files. Nothing in this build registers it, so a fresh install never runs it.
 */
const RETIRING_SERVICE_WORKER = `// Retires the service worker an earlier build left behind. See vite.config.ts.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) await caches.delete(name);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
  })());
});
`;

function retireServiceWorker() {
  return {
    name: 'retire-service-worker',
    generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void }) {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: RETIRING_SERVICE_WORKER });
    },
  };
}

/**
 * Files in public/ that only the website uses, removed from the Android
 * build's output. The app never links to any of them.
 */
const WEB_ONLY_FILES = [
  // The labs: tuning pages opened on the desktop by address.
  'clock-lab.html',
  'gem-lab.html',
  'hebrew-voice-lab.html',
  'motion-lab.html',
  'outline-lab.html',
  'voice-lab.html',
  'voice-control-lab.html',
  'voice-control-lab',
  'name-lab.html',
  'name-lab-names.json',
  'name-lab-sounds.js',
  'name-lab-worker.js',
  'familytree.html',
  'family-tree-data.json',
  // The atlas lab's map layers, 81 MB. Not in git, so never on the site either.
  'atlas',
  // Packs the dev server copied in. The app's packs travel another way.
  'packs',
  // The service worker's add-ons, and the page that repairs a broken worker.
  'push-handler.js',
  'pack-fetch-handler.js',
  'reset.html',
  // Artwork the sign-in emails load from irisbible.com.
  'email',
  // How to put the app on an iPhone.
  'iphone',
  // The Android download page and the version file the app reads from
  // irisbible.com (native/publish-android.mjs writes it).
  'android',
];

function leaveOutWebOnly() {
  return {
    name: 'leave-out-web-only',
    closeBundle() {
      for (const name of WEB_ONLY_FILES) {
        rmSync(resolve(__dirname, 'dist', name), { recursive: true, force: true });
      }
      console.log(`📱 Android build: left out ${WEB_ONLY_FILES.length} web-only files and folders`);
    },
  };
}

export default defineConfig(({ mode }) => {
const android = mode === 'android';
return {
  // When this build was made, for "Last updated" in Settings → Storage & Updates.
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    svelte(),
    // The Android app has no service worker; see retireServiceWorker.
    android ? retireServiceWorker() : VitePWA({
      registerType: 'autoUpdate',
      // Neither of these is a manifest icon, and the glob only picks those up.
      // The badge is drawn by the service worker for a wake alarm; the gem
      // spins while Read Aloud generates speech — which is exactly something
      // people do offline, so it has to be cached.
      // The two KJV faces are needed on first paint, so they get precached.
      // The Custom-theme picker fonts do NOT — see the runtimeCaching rule.
      includeAssets: [
        'notification-badge-96.png',
        'pb-gem.png',
        // The launch splash's black-and-white iris, drawn on every launch.
        'iris-mono.png',
        // Story Mode's stories (lib/stories.ts), about 16 KB, so the
        // dropdown and the pinned title work offline.
        'stories.json',
        // The wordmark's face: drawn by the launch splash on first paint.
        'fonts/milonga-400.woff2',
        'fonts/berry-rotunda.woff2',
        'fonts/teutonic4.woff2',
        // Gentium Plus: the word studies' Greek and pronunciation, which
        // people read offline. About 245 KB for all eight.
        'fonts/gentium-plus-400-greek.woff2',
        'fonts/gentium-plus-400-greek-ext.woff2',
        'fonts/gentium-plus-400-latin.woff2',
        'fonts/gentium-plus-400-latin-ext.woff2',
        'fonts/gentium-plus-700-greek.woff2',
        'fonts/gentium-plus-700-greek-ext.woff2',
        'fonts/gentium-plus-700-latin.woff2',
        'fonts/gentium-plus-700-latin-ext.woff2'
      ],
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        // Drop caches from previous builds, so an abandoned runtime cache does
        // not sit there holding ~30 MB forever.
        cleanupOutdatedCaches: true,
        // Wake alarm push + notification-tap handling. Workbox still generates
        // the service worker; this is its documented slot for adding a push
        // listener, so the caching config below is unaffected.
        // Background Fetch for packs (pack-fetch-handler.js) comes after it
        // and uses its focusOrOpenApp.
        importScripts: ['/push-handler.js', '/pack-fetch-handler.js'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024, // 4 MB
        // TTS runtime files (~30 MB) are cached on first Read Aloud use, not
        // precached — users who never use TTS never pay the download. The
        // voice model itself lives in OPFS, managed by src/lib/tts/.
        // Two standalone pages must bypass the service worker entirely:
        // precaching would replay a stored response, and the navigation
        // fallback below would hand back index.html instead. Both entries are
        // needed — globIgnores keeps the page out of the precache, the denylist
        // keeps the fallback off it — and missing either one is silent.
        //   voice-lab.html    voice auditioning.
        //   familytree.html   the family tree lab (roadmap #25). It is tuned
        //                     and redeployed constantly, so a precached copy
        //                     would keep serving the previous build's dials.
        //                     Its data JSON stays out of the precache too: at
        //                     352 KB it would be charged to every install,
        //                     including everyone who never opens the lab.
        //   gem-lab.html      the breastplate stones prototype, kept as the
        //                     reference copy of src/lib/gems/.
        //   tree-motion-lab   tunes the tree's Grand Entrance. Built from the
        //                     app's own source (a second build input, below),
        //                     so its entry chunk is kept out as well as the
        //                     page; the code it shares with the app is in
        //                     chunks the app precaches anyway.
        //   motion-lab.html   tunes the app's motion (library flip, work tabs,
        //                     dropdowns). Self-contained, like gem-lab.
        //   hebrew-voice-lab  auditions Hebrew read from pointed text by a
        //                     Piper voice. Self-contained, like voice-lab.
        //   connections-lab   tunes the cross-reference arcs. Built from the
        //                     app's own source, like tree-motion-lab, so its
        //                     entry chunk is kept out as well as the page.
        //   connections-grid-lab  tunes the book-by-book grid and its detail
        //                     view. Built from the app's source, the same way.
        //   connections-chord-lab  tunes the chord ring and the reader strip.
        //                     Built from the app's source, the same way.
        //   voice-control-lab  the go/no-go test for Voice Control. Its folder
        //                     (worker, engine, actions) stays out as well; the
        //                     models it downloads are kept in its own cache.
        //   name-lab          hears Bible names and tries spellings for them.
        //                     Its helpers and name list stay out as well.
        //   clock-lab.html    the look gallery for the bedside clock, a separate
        //                     app. Self-contained, like gem-lab.
        //   book-picture-lab  a book's whole text set inside a symbol. Built
        //                     from the app's source, like connections-lab.
        //   reset.html       the recovery page. It exists for the case where
        //                     the worker itself is what is broken, so it is the
        //                     one page that must never be served by the worker.
        //   email/            artwork for the auth emails. It is fetched by
        //                     mail clients from the live origin and never by
        //                     the app, so precaching it would cost every user
        //                     a download nothing here ever reads.
        //   android/          the Android app's download page and the version
        //                     file it reads. Both change with every release,
        //                     so they must always come fresh from the site.
        //   iphone/           how to put the app on an iPhone. Read before the
        //                     app is installed, so nobody needs it offline.
        globIgnores: [
          '**/tts/**',
          '**/voice-lab.html',
          '**/reset.html',
          '**/email/**',
          '**/android/**',
          '**/iphone/**',
          '**/familytree.html',
          '**/family-tree-data.json',
          '**/gem-lab.html',
          '**/tree-motion-lab.html',
          '**/assets/tree-motion-lab-*.js',
          '**/motion-lab.html',
          '**/hebrew-voice-lab.html',
          '**/connections-lab.html',
          '**/assets/connections-lab-*.js',
          '**/connections-grid-lab.html',
          '**/assets/connections-grid-lab-*.js',
          '**/connections-chord-lab.html',
          '**/assets/connections-chord-lab-*.js',
          '**/voice-control-lab.html',
          '**/voice-control-lab/**',
          '**/name-lab*',
          '**/clock-lab.html',
          '**/book-picture-lab.html',
          '**/assets/book-picture-lab-*.js',
        ],
        navigateFallbackDenylist: [
          /^\/voice-lab\.html$/,
          /^\/reset\.html$/,
          /^\/android(\/|$)/,
          /^\/iphone(\/|$)/,
          /^\/familytree\.html$/,
          /^\/gem-lab\.html$/,
          /^\/tree-motion-lab\.html$/,
          /^\/motion-lab\.html$/,
          /^\/hebrew-voice-lab\.html$/,
          /^\/connections-lab\.html$/,
          /^\/connections-grid-lab\.html$/,
          /^\/connections-chord-lab\.html$/,
          /^\/voice-control-lab\.html$/,
          /^\/name-lab\.html$/,
          /^\/clock-lab\.html$/,
          /^\/book-picture-lab\.html$/,
        ],
        runtimeCaching: [
          {
            // .mjs included since onnxruntime 1.19: each .wasm now ships with a
            // loader beside it, and caching only the .wasm would leave Read
            // Aloud broken offline.
            urlPattern: /\/tts\/.+\.(wasm|data|mjs)$/,
            handler: 'CacheFirst',
            options: {
              // Version in the key: same filenames every release, different
              // bytes, and CacheFirst never re-checks. See ortVersion().
              cacheName: `tts-runtime-${ortVersion()}`,
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 8 }
            }
          },
          // Custom-theme reader fonts (~743 KB across 22 files). Cached the
          // first time a font is actually rendered rather than precached, so
          // someone who never opens the Custom theme never downloads any of
          // them. maxEntries covers every face plus the two KJV ones.
          {
            urlPattern: /\/fonts\/.+\.woff2$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'reader-fonts',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 32 }
            }
          }
        ]
      },
      manifest: {
        name: 'irisBible',
        // Android labels notifications with short_name, so this is the name that
        // appears above a wake alarm. Changing it only takes effect after the
        // app is removed from the home screen and re-added.
        short_name: 'irisBible',
        description: 'Immersive Bible reading experience',
        theme_color: '#1a1a1a',
        // Stays dark: Android also paints this behind the system buttons when
        // they're swiped up over the fullscreen app, and the buttons are white.
        background_color: '#1a1a1a',
        display: 'fullscreen',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'pwa-64x64.png',
            sizes: '64x64',
            type: 'image/png'
          },
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      }
    }),
    copyPolishedPacks(), // Only in dev or when VITE_USE_BUNDLED_PACKS=true
    copyTtsRuntime(),    // Read Aloud engine WASM → /tts/ (lazy-cached)
    atlasSearch(),       // dev-only place search over packs/gazetteer.sqlite
    android && leaveOutWebOnly()
  ],
  server: {
    port: 5174,
    strictPort: false,  // Allow fallback to other ports if 5174 is in use
    host: '0.0.0.0',
    proxy: {
      '/api/pwa': {
        target: 'http://localhost:5173',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/pwa/, '')
      }
    },
    fs: {
      allow: ['..', '../..']
    }
  },
  assetsInclude: ['**/*.wasm', '**/*.sqlite'],

  resolve: {
    // onnxruntime 1.19+ ships two builds behind this export condition. The
    // default one references its .wasm statically so a bundler will emit it,
    // which lands a 24 MB copy in assets/ and fails the build when workbox
    // refuses to precache it. We serve the runtime ourselves from /tts/ (see
    // copyTtsRuntime above and wasmPaths in piperEngine.ts), so we want the
    // extern build, which resolves the file at runtime instead.
    // The defaults must be spread back in: conditions replaces, not extends.
    conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    copyPublicDir: true,
    rollupOptions: {
      // The labs that run the app's real code are pages of their own, so they
      // are built alongside the app rather than living in public/. Not in the
      // Android build.
      input: {
        main: resolve(__dirname, 'index.html'),
        ...(android ? {} : {
          'tree-motion-lab': resolve(__dirname, 'tree-motion-lab.html'),
          'connections-lab': resolve(__dirname, 'connections-lab.html'),
          'connections-grid-lab': resolve(__dirname, 'connections-grid-lab.html'),
          'connections-chord-lab': resolve(__dirname, 'connections-chord-lab.html'),
          'book-picture-lab': resolve(__dirname, 'book-picture-lab.html')
        })
      }
    }
  }
};
});



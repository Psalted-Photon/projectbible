<script lang="ts">
  import { reloadApp, startWebHistory } from './lib/back/webHistory';
  import { dumpPreviousInstallLog } from "./lib/install-log";
  import BibleReader from "./components/BibleReader.svelte";
  import ParallelView from "./components/ParallelView.svelte";
  import LookupModal from "./components/LookupModal.svelte";
  import FamilyTreeViewer from "./components/FamilyTreeViewer.svelte";
  import { familyTreeStore } from "./stores/familyTreeStore";
  import WordCloudView from "./components/WordCloudView.svelte";
  import { wordCloudView } from "./stores/bubbleViewStore";
  import { saveSession, restoreSession } from "./lib/sessionRestore";
  import ReadingPlanModal from "./components/ReadingPlanModal.svelte";
  import DailyGreetingModal from "./components/DailyGreetingModal.svelte";
  import OriginalWordPopup from "./components/OriginalWordPopup.svelte";
  import WelcomeModal from "./components/WelcomeModal.svelte";
  import UpdateNotice from "./components/UpdateNotice.svelte";
  import AppNotice from "./components/AppNotice.svelte";
  import PackRunCard from "./components/PackRunCard.svelte";
  import AppConfirm from "./components/AppConfirm.svelte";
  import FloatingTtsPlayer from "./components/FloatingTtsPlayer.svelte";
  import ReadAloudLoading from "./components/ReadAloudLoading.svelte";
  import FloatingBiblePlayer from "./components/FloatingBiblePlayer.svelte";
  import VoiceLayer from "./components/VoiceLayer.svelte";
  import { byHeartGame } from "./lib/byHeart/game";
  import { userProfileStore } from "./stores/userProfileStore";
  import WakeAlarmStart from "./components/WakeAlarmStart.svelte";
  import TutorialLayer from "./tutorial/TutorialLayer.svelte";
  import SharedJoinLayer from "./components/SharedJoinLayer.svelte";
  import MovingScreen from "./components/MovingScreen.svelte";
  import { checkMove, movingScreenOpen } from "./lib/move/moveCheck";
  import { IS_ANDROID_APP } from "./lib/platform";
  import { onPhoneAlarmTap, takeLaunchTap, watchPhoneSchedule } from "./lib/android/alarms";
  import { startAppUpdates } from "./lib/android/appUpdate";
  import { startAppBack } from "./lib/android/back";
  import { startBackViews } from "./lib/back/views";
  import { syncFrontScreenJump } from "./lib/frontScreen";
  import AppUpdateCard from "./components/AppUpdateCard.svelte";
  import JournalLockDialog from "./components/JournalLockDialog.svelte";
  import { quickLockSetup } from "./lib/journalLock/fingerprintOffer";
  import { wakeAlarmStartOpen } from "./stores/wakeAlarmStore";
  import { watchAlarmOpening } from "./lib/alarm/alarmOpening";
  import ProfileModal from "./components/ProfileModal.svelte";
  import WindowContainer from "./components/WindowContainer.svelte";
  import PaneContainer from "./components/PaneContainer.svelte";
  import ProgressModal from "./components/ProgressModal.svelte";
  import { windowStore } from "./lib/stores/windowStore";
  import { currentDownload, showProgressModal } from "./lib/pack-triggers";
  import { onMount } from "svelte";
  import { syncService } from "./lib/sync";
  import { readingPlanModalStore } from "./stores/readingPlanModalStore";  import { localDateStr } from './stores/clockStore';  import { todayStore } from './stores/clockStore';  import { checkAndShowDailyGreeting, dailyGreetingOpen, openDailyGreeting } from './stores/dailyGreetingStore';  import { get } from 'svelte/store';  import "./adapters/SyncedReadingAdapter"; // registers reading plan/progress pull handlers
  import "./adapters/SyncedByHeartStore"; // registers the By Heart pull handler
  import "./adapters/SyncedHighlightAdapter"; // registers verse/word highlight pull handlers
  import { getSettings } from "./adapters/settings";
  import { navigationStore } from "./stores/navigationStore";
  import { parallelStore } from "./stores/parallelStore";
  import { parseRefString } from "./lib/parseRefString";
  import { JOIN_PARAM, normalizeJoinCode } from "./lib/shared/joinCode";
  import { requestJoin } from "./stores/sharedJoinStore";
  import { journalLockVisibilityChanged } from "./lib/journalLock/lockState";
  import { devotionalTargetFromParams, devotionalTargetFromUrl, DEVOTIONAL_PARAMS } from "./lib/devotionals/deepLink";
  import { openDevotional, type DevotionalTarget } from "./stores/devotionalStore";
  import { isInstalledApp } from "./lib/device";
  import { applyOrientationLock } from "./lib/orientation";
  import { showEruda } from "./lib/devOptions";

  let appReady = false;
  /** A devotional reading from the launch URL, opened once the app is ready. */
  let sharedDevotional: DevotionalTarget | null = null;
  let showReadingPlanModal = false;

  // ── Orientation lock (lib/orientation.ts) ─────────────────────────────────
  function handleOrientationChange() {
    const root = document.querySelector('.app-root') as HTMLElement | null;
    if (root) {
      root.style.transition = 'opacity 0.25s ease';
      root.style.opacity = '0';
      setTimeout(() => { root.style.opacity = '1'; }, 350);
    }
    // Do NOT re-apply lock here — it fights the OS on tablet and confuses mobile
  }

  function handleVisibilityResume() {
    if (!document.hidden) {
      void applyOrientationLock();
    }
  }
  // ─────────────────────────────────────────────────────────────────────────

  // Initialize Eruda for mobile debugging
  onMount(() => {
    console.log("🚀 App mounted, initializing...");

    // On hexapla.app: forward an empty device to irisbible.com, or open the
    // moving screen. Does nothing on any other address, and is left out of
    // the Android app, which was never on hexapla.app.
    if (!IS_ANDROID_APP) void checkMove();

    /**
     * Links that arrive with something to open.
     *
     *   ?ref=Genesis 1:1&t=KJV   the tail of a link the Share sheet built.
     *   ?join=ABCDEFGH           an invitation to a shared notebook.
     *
     * Awaited inside init() rather than run from the onMount body, because the
     * translation can only be honored after asking the database what is
     * installed — and the answer has to arrive before appReady lets the reader
     * render, or the verse becomes a jump instead of where it opened.
     */
    const openSharedLink = async () => {
      const params = new URLSearchParams(window.location.search);
      const refParam = params.get('ref');
      const joinParam = params.get(JOIN_PARAM);
      // A devotional reading, shared or from a reminder. Opened once the app
      // is ready; a recipient without the pack gets the install card first.
      sharedDevotional = devotionalTargetFromParams(params);
      if (!refParam && !joinParam && !sharedDevotional) return;

      /*
       * A join code is parked rather than acted on. There is nothing on screen
       * yet to show a sheet in, the session is not necessarily known, and what
       * the code means depends on whether there is an account at all —
       * SharedJoinLayer picks it up once there is an app to answer in.
       */
      if (joinParam) requestJoin(normalizeJoinCode(joinParam));

      try {
        const current = get(navigationStore);
        const target = refParam
          ? parseRefString(refParam, current.book, current.chapter)
          : null;
        if (target) {
          // Honor the sender's translation only where the recipient has it.
          // A cold device has the starter pack and nothing else, so a verse
          // sent in KJV arrives in NET rather than as an empty chapter.
          const wanted = params.get('t')?.toUpperCase();
          let translation = current.translation;
          if (wanted && wanted !== translation.toUpperCase()) {
            const { IndexedDBTextStore } = await import('./adapters/TextStore');
            const installed = await new IndexedDBTextStore().getTranslations();
            if (installed.some((t) => t.id.toUpperCase() === wanted)) translation = wanted;
          }

          navigationStore.navigateToVerse(
            translation,
            target.book,
            target.chapter,
            target.verse,
          );
        }
      } catch (error) {
        // A malformed ref must not stop the app from starting.
        console.warn('Could not open shared link:', error);
      }

      // Strip the params either way. Left in place they would drag the reader
      // back here on every reload, including the auto-update reload — and a
      // join code left in the address bar would re-open the sheet every time.
      const rest = new URLSearchParams(window.location.search);
      rest.delete('ref');
      rest.delete('t');
      rest.delete(JOIN_PARAM);
      for (const p of DEVOTIONAL_PARAMS) rest.delete(p);
      const restQuery = rest.toString();
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + (restQuery ? `?${restQuery}` : ''),
      );
    };

    /**
     * The Android app's alarm and reminder taps (lib/android/alarms.ts). They
     * come as the same links the web opens, /?alarm=1 and /?devo=today&s=…,
     * but handed over by the app rather than in the address.
     */
    const openPhoneTap = (url: string) => {
      const params = new URL(url, window.location.origin).searchParams;
      if (params.has('devo')) {
        const target = devotionalTargetFromParams(params);
        if (target) setTimeout(() => openDevotional(target), 0);
      } else {
        wakeAlarmStartOpen.set(true);
      }
    };

    const init = async () => {
      // In the app, the alarm or reminder notification that started it.
      const phoneTap = IS_ANDROID_APP ? await takeLaunchTap() : null;
      // A launch from a link, a reminder or the alarm is going somewhere of
      // its own, so it does not bring back what was open before.
      const launchedWithPurpose = window.location.search.length > 1 || phoneTap !== null;
      await openSharedLink();
      appReady = true;
      if (!launchedWithPurpose) restoreSession();
      if (sharedDevotional) {
        const target = sharedDevotional;
        sharedDevotional = null;
        setTimeout(() => openDevotional(target), 0);
      }
      if (phoneTap) openPhoneTap(phoneTap);
      console.log("✅ App ready (auto-update test build 2)");

      // Eruda always loads in production -- it is how this app gets debugged
      // on a real phone, and its console has to be running to catch anything.
      // Only its floating button is hidden, until "Show eruda button" is
      // switched on in Settings → Dev Options on this device.
      //
      // Loaded after the reader is on screen, not before: it is half a megabyte
      // and used to be the last thing the "Loading App..." screen waited for.
      // The price is that whatever is logged during launch happens before there
      // is an eruda console to catch it, so it is missing from its Console tab.
      if (typeof window !== "undefined") {
        const eruda = await import("eruda");
        eruda.default.init();
        // Make the eruda button draggable
        eruda.default.position({
          x: window.innerWidth - 60,
          y: window.innerHeight - 60,
        });
        // Synchronous with init(), so a hidden button never paints even once.
        const entryBtn = eruda.default.get("entryBtn");
        showEruda.subscribe((on) => {
          if (on) {
            entryBtn.show();
          } else {
            eruda.default.hide();
            entryBtn.hide();
          }
        });
        console.log("🐛 Eruda initialized");
        // Only now is there a console to print into. The startup replay in
        // main.ts runs before this and is therefore invisible on the phone.
        dumpPreviousInstallLog();
        // Same for anything the Content-Security-Policy caught during launch
        // (public/startup.js keeps the list).
        for (const line of (window as { __cspViolations?: string[] }).__cspViolations ?? []) {
          console.warn(line);
        }
      }
    };

    const handleVisibility = () => {
      // The journal lock's relock clock starts when the app is left and is
      // checked on the way back, before anything else runs.
      journalLockVisibilityChanged(document.hidden);
      if (document.hidden) {
        // Opening a folding phone relaunches the app on the other screen, so
        // what is open is written down every time the app is left.
        saveSession();
        return;
      }
      // Re-sync when the user switches back to this tab so progress written
      // on another device is pulled into IndexedDB. Throttled to at most
      // once every 30 s and guarded by the forceSync mutex so it can never
      // pile up or leave the status stuck on "Syncing..."
      void syncService.forceSync(30_000);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    // A page torn down without being hidden first (a reload) saves here.
    window.addEventListener("pagehide", saveSession);

    // Re-enforce orientation lock on visibility resume (handles tablet app-switching)
    document.addEventListener("visibilitychange", handleVisibilityResume);
    // Keep the next alarm's opening saved, refreshed while the app is open and idle.
    const stopAlarmOpening = watchAlarmOpening();
    
    // Apply orientation lock based on saved setting
    void applyOrientationLock();

    // Re-apply orientation lock whenever settings are saved
    window.addEventListener('settingsUpdated', applyOrientationLock);

    // Fade-in transition when orientation changes
    screen.orientation?.addEventListener('change', handleOrientationChange);

    // Initialize sync service (connects if user is already signed in)
    void syncService.init();
    void init();

    const unsubscribeReadingPlan = readingPlanModalStore.subscribe((value) => {
      if (showReadingPlanModal !== value) {
        showReadingPlanModal = value;
      }
    });

    // Global keyboard shortcuts
    const handleGlobalKeydown = (e: KeyboardEvent) => {
      // Check if user is typing in an input field
      const target = e.target as HTMLElement;
      const isInputField = target.tagName === 'INPUT' || 
                          target.tagName === 'TEXTAREA' || 
                          target.contentEditable === 'true';
      
      // J key - open journal (only if not typing)
      if (e.key === 'j' && !e.ctrlKey && !e.metaKey && !e.altKey && !isInputField) {
        e.preventDefault();
        const windowId = windowStore.createWindow('right', 50);
        if (windowId) {
          windowStore.setWindowContent(windowId, 'journal', {
            date: localDateStr(new Date())
          });
        }
      }
    };
    
    document.addEventListener('keydown', handleGlobalKeydown);

    // Auto-update on open: check for a new service worker now and whenever the
    // app returns to the foreground (an installed PWA usually resumes rather
    // than relaunching, so onMount alone misses most "reopens"). When a new
    // worker takes control, reload once so the update is visible immediately;
    // UpdateNotice shows "Running Latest Version" after that reload. The
    // hadController guard skips the very first install, and the one-shot flag
    // prevents reload loops.
    let swReloaded = false;
    const hadController =
      'serviceWorker' in navigator && !!navigator.serviceWorker.controller;
    const handleControllerChange = () => {
      if (swReloaded || !hadController) return;
      if (getSettings().autoCheckUpdates === false) return;
      swReloaded = true;
      sessionStorage.setItem('pb-updated', '1');
      // Remember an open Verse of the Day so the reload doesn't swallow it.
      // Covers the case where today's greeting was already dismissed and then
      // reopened from the navbar — checkAndShowDailyGreeting won't restore that.
      if (get(dailyGreetingOpen)) sessionStorage.setItem('pb-votd-open', '1');
      reloadApp();
    };
    const checkForSwUpdate = () => {
      if (getSettings().autoCheckUpdates === false) return;
      if (!('serviceWorker' in navigator)) return;
      navigator.serviceWorker.ready
        .then((reg) => reg.update().catch(() => { /* silent */ }))
        .catch(() => { /* silent */ });
    };
    const handleVisibilityUpdateCheck = () => {
      if (!document.hidden) checkForSwUpdate();
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    }
    document.addEventListener('visibilitychange', handleVisibilityUpdateCheck);
    checkForSwUpdate();

    // ── Wake alarm ──────────────────────────────────────────────────────────
    // Two ways in. A cold launch arrives at ?alarm=1, the URL the service
    // worker opened. A warm launch (app already running, notification tapped)
    // gets no navigation at all, so the service worker messages us instead.
    const openWakeAlarmStart = () => wakeAlarmStartOpen.set(true);

    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('alarm') === '1') {
        openWakeAlarmStart();
        // Strip the flag so a later reload — including the auto-update reload
        // above — does not resurrect the start screen.
        params.delete('alarm');
        params.delete('test');
        const query = params.toString();
        window.history.replaceState(window.history.state, '', window.location.pathname + (query ? `?${query}` : ''));
      }
    } catch {
      // A malformed URL must not stop the app from starting.
    }

    // The app sets the alarm and reminders on the phone. Hand it the times
    // now and whenever settings change, and hear taps while it is running.
    // The phone's Back: one list of what it can undo (lib/back). In the app,
    // the IrisBack plugin presses it; on the website, the browser's own Back
    // does, through one history step per entry.
    try {
      startBackViews();
      if (IS_ANDROID_APP) startAppBack();
      else startWebHistory();
    } catch (err) {
      console.warn("[back] couldn't start", err);
    }

    if (IS_ANDROID_APP) {
      watchPhoneSchedule();
      onPhoneAlarmTap(openPhoneTap);
      // The APK from irisbible.com looks for a newer version of itself.
      startAppUpdates();
      // The phone acts on "Jump to the front screen" when it is closed, so it
      // keeps a copy; Settings hands over each change itself.
      syncFrontScreenJump();
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'wake-alarm-opened') openWakeAlarmStart();
      // A devotional reminder tapped while the app was already open.
      if (event.data?.type === 'devotional-opened') {
        const target = devotionalTargetFromUrl(String(event.data.url ?? ''));
        if (target) openDevotional(target);
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
      // Say whether this window is the installed app or a browser tab, so a
      // notification tap brings forward the app rather than a browser tab
      // left open in Chrome. See push-handler.js.
      navigator.serviceWorker.ready
        .then((registration) => registration.active?.postMessage({ type: 'window-kind', app: isInstalledApp() }))
        .catch(() => {});
    }

    // Show daily greeting on first open of each new day
    setTimeout(() => checkAndShowDailyGreeting(), 800);

    // Also trigger when the date rolls over at midnight while the app is open
    const unsubscribeToday = todayStore.subscribe(() => checkAndShowDailyGreeting());

    // Restore a Verse of the Day that was open when the auto-update reloaded us
    if (sessionStorage.getItem('pb-votd-open')) {
      sessionStorage.removeItem('pb-votd-open');
      openDailyGreeting();
    }

    return () => {
      stopAlarmOpening();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", saveSession);
      document.removeEventListener('visibilitychange', handleVisibilityUpdateCheck);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
      document.removeEventListener('keydown', handleGlobalKeydown);
      window.removeEventListener('settingsUpdated', applyOrientationLock);
      screen.orientation?.removeEventListener('change', handleOrientationChange);
      unsubscribeReadingPlan();
      unsubscribeToday();
    };
  });

  $: readingPlanModalStore.set(showReadingPlanModal);
  // By Heart is for signed-in accounts, and a game is no exception.
  $: gameSession = $userProfileStore.isSignedIn ? $byHeartGame : null;

  // Calculate main content area based on open panels
  $: leftPanels = $windowStore.filter((w) => w.edge === "left");
  $: rightPanels = $windowStore.filter((w) => w.edge === "right");
  $: topPanels = $windowStore.filter((w) => w.edge === "top");
  $: bottomPanels = $windowStore.filter((w) => w.edge === "bottom");

  $: leftWidth = leftPanels.reduce((sum, p) => sum + p.size, 0);
  $: rightWidth = rightPanels.reduce((sum, p) => sum + p.size, 0);
  $: topHeight = topPanels.reduce((sum, p) => sum + p.size, 0);
  $: bottomHeight = bottomPanels.reduce((sum, p) => sum + p.size, 0);

  $: mainContentStyle = `
    position: fixed;
    left: ${leftWidth}%;
    right: ${rightWidth}%;
    top: ${topHeight}%;
    bottom: ${bottomHeight}%;
  `;

  // Log main content area changes
  $: {
    console.log("📐 MAIN CONTENT AREA:", {
      leftPanels: leftPanels.length,
      rightPanels: rightPanels.length,
      topPanels: topPanels.length,
      bottomPanels: bottomPanels.length,
      margins: {
        left: `${leftWidth.toFixed(1)}%`,
        right: `${rightWidth.toFixed(1)}%`,
        top: `${topHeight.toFixed(1)}%`,
        bottom: `${bottomHeight.toFixed(1)}%`,
      },
      availableWidth: `${(100 - leftWidth - rightWidth).toFixed(1)}%`,
      availableHeight: `${(100 - topHeight - bottomHeight).toFixed(1)}%`,
    });
  }
</script>

<div class="app-root">
  {#if !appReady}
    <div
      style="display: flex; align-items: center; justify-content: center; height: 100vh; color: white; font-size: 20px;"
    >
      Loading app...
    </div>
  {:else}
    <div class="main-content themed" style={mainContentStyle}>
      <BibleReader />
    </div>
    <WindowContainer />
    <PaneContainer />
    <ProgressModal progress={$currentDownload} visible={$showProgressModal} />
    
    <!-- The one lookup card: dictionary, topical, encyclopedia and bios all
         live in it, and the tabs across its top switch between them. -->
    <LookupModal />

    <!-- The family tree, full screen over everything else (roadmap #25).
         Nothing under it unmounts — this is an overlay, not a route. -->
    {#if $familyTreeStore.isOpen}<FamilyTreeViewer />{/if}

    <!-- A book's word cloud, full screen, from its chapter 1 title or Introduction. -->
    {#if $wordCloudView}<WordCloudView open={$wordCloudView} />{/if}

    <!-- Shared Reading Plan Modal -->
    <ReadingPlanModal bind:isOpen={showReadingPlanModal} />

    <!-- Shared Profile Modal -->
    <ProfileModal />

    <!-- Daily Greeting & Verse of the Day -->
    <DailyGreetingModal />

    <!-- Shown once, when a new account comes back from its confirmation link -->
    <WelcomeModal />

    <!-- "Running Latest Version" toast after an auto-update reload -->
    <UpdateNotice />

    <!-- A Greek or Hebrew word's meaning, tapped inside commentaries and definitions -->
    <OriginalWordPopup />

    <!-- In-app messages (installs, removals, errors) in place of alert() -->
    <AppNotice />

    <!-- Finishing a background pack download the app was closed during -->
    <PackRunCard />

    <!-- In the app only: a new version of the app, its download and Install
         (lib/android/appUpdate.ts). -->
    {#if IS_ANDROID_APP}
      <AppUpdateCard />
    {/if}

    <!-- In-app yes/no questions in place of confirm() -->
    <AppConfirm />

    <!-- Read Aloud for commentaries and devotionals. Draws nothing while
         scripture, or nothing, is being read. -->
    <FloatingTtsPlayer />

    <!-- Read Aloud for scripture once its player is pulled out of the navbar.
         Draws nothing while it is docked there. -->
    <FloatingBiblePlayer />

    <!-- How long until Read Aloud speaks, and the way to a lighter voice.
         Draws nothing once it is speaking. -->
    <ReadAloudLoading />

    <!-- Voice Control: the mic button while it's switched on, and what a held
         mic shows. Loads no models until the first command. -->
    <VoiceLayer />

    <!-- Wake alarm start screen — shown when opened from an alarm notification -->
    <WakeAlarmStart />

    <!-- Tutorial Mode — draws nothing and loads nothing while it is off -->
    <TutorialLayer />

    <!-- A ?join= link, or a code typed into the Shared tab. Draws nothing
         until one arrives. -->
    <SharedJoinLayer />

    <!-- On hexapla.app only: "irisBible has a new home". Opens from
         lib/move/moveCheck.ts, never blocks the app for good. -->
    {#if !IS_ANDROID_APP && $movingScreenOpen}
      <MovingScreen />
    {/if}

    <!-- In the app only: locking the journal from the fingerprint offer
         (lib/journalLock/fingerprintOffer.ts), straight to the fingerprint. -->
    {#if IS_ANDROID_APP && $quickLockSetup}
      <JournalLockDialog kind="turn-on" quick on:close={() => quickLockSetup.set(false)} />
    {/if}

    <!-- Parallel accounts. Not a docked window: it covers the reader whole, and
         mounting it behind the {#if} rather than hiding it is what guarantees
         four readers cost nothing while it is closed. Last in the list so it
         sits over the window layer without needing a z-index above the modals,
         which still open on top of it. -->
    {#if $parallelStore.active}
      <ParallelView />
    {/if}

    <!-- A By Heart game, over everything. Loaded only when one opens. -->
    {#if gameSession?.drill}
      {#await import('./components/byHeart/ByHeartDrill.svelte') then drill}
        <svelte:component this={drill.default} session={gameSession} />
      {/await}
    {:else if gameSession}
      {#await import('./components/byHeart/ByHeartGame.svelte') then game}
        {#key gameSession.id}
          <svelte:component this={game.default} session={gameSession} />
        {/key}
      {/await}
    {/if}
  {/if}
</div>

<style>
  :global(body) {
    margin: 0;
    padding: 0;
    overflow: hidden;
  }

  :global(body.light-theme) {
    background: #f5f5f5;
  }

  /* A Phosphor icon sitting in a line of text. */
  :global(svg.ph-inline) {
    display: inline-block;
    vertical-align: -0.15em;
    flex-shrink: 0;
  }

  :global(body.sepia-theme) {
    background: #f6f0e3;
  }

  :global(body.light-theme .themed) {
    filter: invert(1) hue-rotate(180deg);
  }

  :global(body.light-theme .themed .emoji) {
    filter: invert(1) hue-rotate(180deg);
  }

  :global(body.sepia-theme .themed) {
    filter: invert(1) hue-rotate(180deg) sepia(0.5) saturate(0.85);
  }

  :global(body.sepia-theme .themed .emoji) {
    filter: invert(1) hue-rotate(180deg);
  }

  /* Red-letter (Jesus' words) — theme-aware */
  /* On light/sepia themes, the parent .themed has filter: invert(1) hue-rotate(180deg)
     which bleaches red. We apply the same filter on .red-letter itself to cancel it,
     so the CSS color renders directly. Sepia still goes through sepia(0.5) saturate(0.85)
     so a more vivid starting color is used there. */
  :global(.red-letter) { color: #CC0000; }
  :global(body.dark-theme .red-letter) { color: #FF3F3F; }
  :global(body.light-theme .red-letter) {
    filter: invert(1) hue-rotate(180deg);
    color: #CC0000;
  }
  :global(body.sepia-theme .red-letter) {
    filter: invert(1) hue-rotate(180deg);
    color: #FF2020;
  }
  /* Custom theme applies no filter to .themed at all, so the color renders
     directly. --reader-red is derived from the chosen background's luminance
     (see lib/themeColors.ts) and always wins over the user's text color —
     red letter is the one thing the Custom theme does not hand over. */
  :global(body.custom-theme .red-letter) {
    color: var(--reader-red, #FF3F3F);
  }

  /* Hide scrollbars but keep scroll functionality */
  :global(*) {
    scrollbar-width: none; /* Firefox */
    -ms-overflow-style: none; /* IE and Edge */
  }

  :global(*::-webkit-scrollbar) {
    display: none; /* Chrome, Safari, Opera */
  }

  /* Motion shared by every component (lib/motion.ts). The variables are
     already adjusted for the Motion setting, so nothing here checks it. */

  /* A section's caret: one arrow pointing right that turns to point down when
     the section opens, instead of one arrow swapped for another. Give it
     class:open. */
  :global(.motion-caret) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    transition: transform var(--motion-chevron-ms, 0ms) var(--ease-standard, ease);
  }
  :global(.motion-caret.open) {
    transform: rotate(90deg);
  }

  /* "Loading…" that only appears once loading has taken 300ms, so a quick load
     never flashes it, and then fades in. The wait holds on every Motion
     setting: it isn't movement, it's not showing what isn't needed. */
  :global(.show-late) {
    animation: motion-show-late var(--motion-fade-ms, 0ms) 300ms backwards;
  }
  @keyframes -global-motion-show-late {
    from {
      opacity: 0;
    }
  }

  .app-root {
    width: 100%;
    height: 100vh;
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: row;
    background: #1a1a1a;
  }

  .main-content {
    position: fixed;
    box-sizing: border-box;
    /* `clip`, not `auto` or `hidden`. .bible-reader scrolls itself, so this box
       never needs to — and when it *can* scroll, it breaks light and sepia. The
       theme filter on .themed makes this element the containing block for the
       reader's fixed overlays, so the annotation sheet parked off-screen at
       translateY(100%) turns into ~52vh of real scrollable overflow in here. The
       sheet's scrollIntoView (it jumps to the clicked author) then scrolls every
       scrollable ancestor, including this one, dragging the reader and its sticky
       navbar up out of view. `hidden` would not be enough: it still creates a
       programmatically scrollable container that scrollIntoView can move. On a
       browser too old for `clip` the first declaration still clips, which is a
       far better fallback than dropping to the `visible` default. */
    overflow: hidden;
    overflow: clip;
    transition:
      left 0.3s ease,
      right 0.3s ease,
      top 0.3s ease,
      bottom 0.3s ease;
    z-index: 1;
  }
</style>

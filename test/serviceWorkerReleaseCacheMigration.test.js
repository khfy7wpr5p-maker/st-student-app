import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const SCOPE = "https://student.example/";

function makeResponse(body, { ok = true } = {}) {
  return {
    ok,
    body,
    clone() {
      return makeResponse(body, { ok });
    },
  };
}

function requestKey(request) {
  if (typeof request === "string") {
    return new URL(request, SCOPE).href;
  }
  return request.url;
}

test("installed stale v20–v55 shells migrate atomically to v56 and reopen offline", async () => {
  const source = await readFile(
    new URL("../service-worker.js", import.meta.url),
    "utf8",
  );
  const listeners = new Map();
  const cacheEntries = new Map();
  const deletedCacheNames = [];
  let claimCalls = 0;
  let skipWaitingCalls = 0;
  let sampleCacheWriteFails = false;
  let sampleCacheOpenFails = false;

  function entriesFor(name) {
    if (!cacheEntries.has(name)) {
      cacheEntries.set(name, new Map());
    }
    return cacheEntries.get(name);
  }

  function cacheFor(name) {
    const entries = entriesFor(name);
    return {
      async addAll(assets) {
        for (const asset of assets) {
          const key = requestKey(asset);
          const body = key.endsWith("/index.html")
            ? "account-presence-usage-shell"
            : `current:${key}`;
          entries.set(key, makeResponse(body));
        }
      },
      async add(asset) {
        const key = requestKey(asset);
        entries.set(key, makeResponse(`runtime:${key}`));
      },
      async put(request, response) {
        if (name === "st-student-samples-v1" && sampleCacheWriteFails) {
          throw new Error("QuotaExceededError");
        }
        entries.set(requestKey(request), response);
      },
      async match(request) {
        return entries.get(requestKey(request));
      },
      async delete(request) {
        return entries.delete(requestKey(request));
      },
      async keys() {
        return [...entries.keys()].map((url) => ({ url }));
      },
    };
  }

  entriesFor("st-student-shell-v17").set(
    "https://student.example/index.html",
    makeResponse("older-shell"),
  );
  entriesFor("st-student-shell-v18").set(
    "https://student.example/index.html",
    makeResponse("legacy-playback-shell-entry"),
  );
  entriesFor("st-student-shell-v18").set(
    "https://student.example/src/ui/renderStudentApp.js",
    makeResponse("legacy-render-student-app"),
  );
  entriesFor("st-student-shell-v20").set(
    "https://student.example/index.html",
    makeResponse("pre-student-ui-01-shell"),
  );
  entriesFor("st-student-shell-v20").set(
    "https://student.example/src/ui/main.js",
    makeResponse("pre-student-ui-01-main"),
  );
  entriesFor("st-student-shell-v21").set(
    "https://student.example/index.html",
    makeResponse("preview-fusion-lite-shell"),
  );
  entriesFor("st-student-shell-v22").set(
    "https://student.example/index.html",
    makeResponse("dynamic-icon-metadata-shell"),
  );
  entriesFor("st-student-shell-v23").set(
    "https://student.example/index.html",
    makeResponse("static-icon-v1-shell"),
  );
  entriesFor("st-student-shell-v24").set(
    "https://student.example/index.html",
    makeResponse("icon-v2-shell-without-account-invite"),
  );
  entriesFor("st-student-shell-v25").set(
    "https://student.example/index.html",
    makeResponse("account-invite-shell-without-presence-usage"),
  );
  entriesFor("st-student-shell-v26").set(
    "https://student.example/index.html",
    makeResponse("presence-usage-shell-without-score-audio"),
  );
  entriesFor("st-student-shell-v27").set(
    "https://student.example/index.html",
    makeResponse("score-audio-shell-before-playback-fixes"),
  );
  entriesFor("st-student-shell-v28").set(
    "https://student.example/src/practice/scoreFollowIndex.js",
    makeResponse("score-follow-before-generated-tab-highlights"),
  );
  entriesFor("st-student-shell-v29").set(
    "https://student.example/vendor/st-score-runtime/modules/adapter-osmd.js",
    makeResponse("renderer-before-vf-tabnote-group-fix"),
  );

  entriesFor("st-student-shell-v30").set(
    "https://student.example/src/practice/scoreFollowIndex.js",
    makeResponse("score-follow-before-embedded-tab-highlights"),
  );

  for (const module of ["scoreFollowCoordinator.js", "notationAdapter.js"]) {
    entriesFor("st-student-shell-v31").set(
      `https://student.example/src/practice/${module}`,
      makeResponse("before-follow-startup-recovery"),
    );
  }

  const staleShellFixtures = [
    [32, "src/ui/main.js", "bootstrap-before-background-audio-initialization"],
    [33, "src/ui/renderStudentApp.js", "before-fusion-home"],
    [34, "src/ui/renderStudentApp.js", "before-work-fusion"],
    [35, "src/ui/renderStudentApp.js", "before-pool-fusion"],
    [36, "src/ui/renderPieceWorkspace.js", "before-piece-workspace-fusion"],
    [37, "src/ui/piece-workspace-fusion.css", "before-mobile-piece-reading"],
    [38, "vendor/st-score-runtime/modules/adapter-osmd.js", "before-tab-resize-follow"],
    [39, "src/ui/pieceWorkspacePresentation.js", "before-green-cursor-projection"],
    [40, "src/ui/main.js", "before-account-lifecycle-rejection-handlers"],
    [41, "src/ui/main.js", "bootstrap-with-unhandled-render-promises"],
    [42, "src/ui/mountStudentApp.js", "mount-with-unhandled-render-promises"],
    [42, "src/practice/notationRuntimeLoader.js", "loader-with-unmarked-installation"],
    [43, "src/ui/piece-workspace-fusion.css", "before-violin-board-below-score"],
    [43, "src/ui/violinFingerboard.js", "before-finger-number-markers"],
    [44, "src/ui/piece-workspace-fusion.css", "before-compact-violin-dock"],
    [45, "src/playback/studentPlaybackPort.js", "global-violin-route-before-multipart-audio-repair"],
    [46, "src/playback/playbackPartRouting.js", "before-explicit-instrument-assignment"],
    [47, "src/playback/scoreAudioVoiceAdapter.js", "before-forte-bank-and-dynamics"],
    [48, "src/offline/secureDeliveryOfflineReadService.js", "before-offline-revocation-reconciliation"],
    [48, "src/offline/indexedDbOfflineRepository.js", "before-durable-access-tombstones"],
    [49, "src/ui/violinFingerboard.js", "before-realistic-violin-materials"],
    [49, "src/ui/piece-workspace-fusion.css", "before-realistic-violin-surface"],
    [50, "index.html", "before-realistic-chord-styles"],
    [50, "src/ui/chordDiagramSvg.js", "before-realistic-chord-materials"],
    [51, "src/ui/main.js", "before-count-in"],
    [52, "src/ui/main.js", "before-password-recovery"],
    [53, "src/ui/violinDockPresentation.js", "before-wide-score-follow"],
    [53, "src/ui/piece-workspace-fusion.css", "before-fixed-desktop-dock"],
    [53, "src/practice/scoreFollowCoordinator.js", "before-transport-state"],
    [53, "src/ui/mountStudentApp.js", "before-scroll-binding"],
    [54, "src/playback/webAudioPianoEngine.js", "before-continuous-clicks"],
    [54, "src/ui/renderPracticeWorkspace.js", "before-metronome-control"],
    [55, "src/playback/musicXmlMeter.js", "before-shared-meter"],
    [55, "src/playback/musicXmlApproximatePlayback.js", "before-bar-alignment"],
  ];
  for (const [version, asset, body] of staleShellFixtures) {
    entriesFor(`st-student-shell-v${version}`).set(
      new URL(asset, SCOPE).href,
      makeResponse(body),
    );
  }

  const oldViolinUrl = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/1.1.0/Strings/Solo%20Violin/Arco%20Vib/LLVln_ArcoVib_C4_p.wav';
  entriesFor('st-student-samples-v1').set(oldViolinUrl, makeResponse('cached-v47-p-violin'));

  const cachesObject = {
    async open(name) {
      if (name === "st-student-samples-v1" && sampleCacheOpenFails) {
        throw new Error("CacheStorage unavailable");
      }
      return cacheFor(name);
    },
    async keys() {
      return [...cacheEntries.keys()];
    },
    async delete(name) {
      deletedCacheNames.push(name);
      return cacheEntries.delete(name);
    },
  };

  let sampleNetworkOnline = true;
  let sampleNetworkCalls = 0;
  const fetchFunction = async (request) => {
    const key = requestKey(request);
    if (
      key.startsWith(
        "https://raw.githubusercontent.com/Tonejs/audio/efd8296360f9526e379bfbe5c1698ff54d6a1d34/salamander/",
      )
    ) {
      sampleNetworkCalls += 1;
      if (!sampleNetworkOnline) {
        throw new Error("offline");
      }
      return makeResponse(`sample:${key}`);
    }
    return makeResponse("firebase-runtime", { ok: false });
  };

  const selfObject = {
    registration: {
      scope: SCOPE,
    },
    location: {
      origin: "https://student.example",
    },
    clients: {
      async claim() {
        claimCalls += 1;
      },
    },
    async skipWaiting() {
      skipWaitingCalls += 1;
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
  };

  vm.runInNewContext(source, {
    self: selfObject,
    caches: cachesObject,
    fetch: fetchFunction,
    URL,
    console,
  });

  let installPromise;
  listeners.get("install")({
    waitUntil(promise) {
      installPromise = promise;
    },
  });
  await installPromise;

  assert.equal(skipWaitingCalls, 1);
  for (const [version, asset, body] of staleShellFixtures.filter(([version]) => version >= 53)) {
    const url = new URL(asset, SCOPE).href;
    assert.equal(entriesFor(`st-student-shell-v${version}`).get(url)?.body,
      body, "install preserves the active score view until activation");
    assert.equal(entriesFor("st-student-shell-v56").get(url)?.body,
      `current:${url}`, "new shell contains the updated playback and layout");
  }
  for (const [version, asset, body] of staleShellFixtures.filter(([version]) => version === 50)) {
    const url = new URL(asset, SCOPE).href;
    assert.equal(entriesFor(`st-student-shell-v${version}`).get(url)?.body,
      body, "install preserves active v50 chord/index bytes until activation");
    assert.equal(entriesFor("st-student-shell-v56").get(url)?.body,
      asset === "index.html" ? "account-presence-usage-shell" : `current:${url}`,
      "new shell contains the realistic chord presentation");
  }

  for (const [version, asset, body] of staleShellFixtures.filter(([version]) => version === 49)) {
    const url = new URL(asset, SCOPE).href;
    assert.equal(entriesFor(`st-student-shell-v${version}`).get(url)?.body,
      body, "install preserves the active v49 violin view until activation");
    assert.equal(entriesFor("st-student-shell-v56").get(url)?.body,
      `current:${url}`, "new shell contains the realistic violin view");
  }
  for (const [version, asset, body] of staleShellFixtures.filter(([version]) => version === 42)) {
    const url = new URL(asset, SCOPE).href;
    assert.equal(entriesFor(`st-student-shell-v${version}`).get(url)?.body,
      body, "install preserves the active v42 modules");
    assert.equal(entriesFor("st-student-shell-v56").get(url)?.body,
      `current:${url}`, "new shell contains the promise-handling fixes");
  }
  for (const [version, asset, body] of staleShellFixtures.filter(([version]) => version === 43)) {
    const url = new URL(asset, SCOPE).href;
    assert.equal(entriesFor(`st-student-shell-v${version}`).get(url)?.body,
      body, "installation preserves active v43 bytes");
    assert.equal(entriesFor("st-student-shell-v56").get(url)?.body,
      `current:${url}`, "new shell contains the violin board update");
  }
  assert.equal(entriesFor("st-student-shell-v41").get("https://student.example/src/ui/main.js")?.body,
    "bootstrap-with-unhandled-render-promises", "install preserves active v41 bootstrap bytes");
  assert.equal(entriesFor("st-student-shell-v32").get("https://student.example/src/ui/main.js")?.body,
    "bootstrap-before-background-audio-initialization", "install preserves active bootstrap bytes");
  assert.equal(entriesFor("st-student-shell-v56").get("https://student.example/src/ui/main.js")?.body,
    "current:https://student.example/src/ui/main.js", "new shell contains the nonblocking bootstrap");
  for (const module of ["scoreFollowCoordinator.js", "notationAdapter.js"]) {
    const url = `https://student.example/src/practice/${module}`;
    assert.equal(entriesFor("st-student-shell-v31").get(url)?.body,
      "before-follow-startup-recovery", "installation preserves the active v31 modules");
    assert.equal(entriesFor("st-student-shell-v56").get(url)?.body,
      `current:${url}`, "new shell contains recovery modules");
  }
  assert.equal(
    entriesFor("st-student-shell-v30").get("https://student.example/src/practice/scoreFollowIndex.js").body,
    "score-follow-before-embedded-tab-highlights",
    "install must not overwrite bytes still used by the previous worker",
  );
  assert.equal(
    entriesFor("st-student-shell-v56").get("https://student.example/src/practice/scoreFollowIndex.js").body,
    "current:https://student.example/src/practice/scoreFollowIndex.js",
  );
  assert.equal(
    entriesFor("st-student-shell-v25")
      .get("https://student.example/index.html")
      .body,
    "account-invite-shell-without-presence-usage",
  );
  assert.equal(
    entriesFor("st-student-shell-v56")
      .get("https://student.example/index.html")
      .body,
    "account-presence-usage-shell",
  );

  for (const asset of [
    "src/ui/sign-in-fusion-lite.css",
    "src/assets/st-student-logo.png",
    "src/assets/st-student-waveform.svg",
    "src/manifest.webmanifest",
    "src/assets/st-student-icon-192.png",
    "src/assets/st-student-icon-512.png",
    "src/assets/st-student-apple-touch-icon.png",
    "src/config/accountServiceConfig.js",
    "src/ui/student-work-fusion.css",
    "src/assets/work-fusion-music.svg",
    "src/auth/inviteFragment.js",
    "src/auth/inviteActivationFlow.js",
    "src/providers/accountService/accountServiceApiClient.js",
    "src/ui/inviteBootstrap.js",
    "src/ui/mountInviteActivation.js",
    "src/providers/firebase/firebasePresenceWriter.js",
    "src/account/accountUsageSessionReporter.js",
    "src/account/accountLifecycleCoordinator.js",
  ]) {
    assert.equal(
      entriesFor("st-student-shell-v56").has(
        `https://student.example/${asset}`,
      ),
      true,
      asset,
    );
  }

  let activatePromise;
  listeners.get("activate")({
    waitUntil(promise) {
      activatePromise = promise;
    },
  });
  await activatePromise;
  assert.equal(entriesFor('st-student-samples-v1').get(oldViolinUrl)?.body, 'cached-v47-p-violin');
  for (const name of ['audioCalibration.js', 'musicXmlDynamics.js']) {
    const key = new URL('src/playback/' + name, SCOPE).href;
    assert.equal(entriesFor('st-student-shell-v56').get(key)?.body, 'current:' + key);
  }
  let oldViolinResponse;
  listeners.get('fetch')({request:{url:oldViolinUrl,method:'GET'}, respondWith(p){oldViolinResponse=p;}});
  assert.equal((await oldViolinResponse).body, 'cached-v47-p-violin');


  assert.deepEqual(deletedCacheNames, [
    "st-student-shell-v17",
    "st-student-shell-v20",
    "st-student-shell-v21",
    "st-student-shell-v22",
    "st-student-shell-v23",
    "st-student-shell-v24",
    "st-student-shell-v25",
    "st-student-shell-v26",
    "st-student-shell-v27",
    "st-student-shell-v28",
    "st-student-shell-v29",
    "st-student-shell-v30",
    "st-student-shell-v31",
    "st-student-shell-v32",
    "st-student-shell-v33",
    "st-student-shell-v34",
    "st-student-shell-v35",
    "st-student-shell-v36",
    "st-student-shell-v37",
    "st-student-shell-v38",
    "st-student-shell-v39",
    "st-student-shell-v40",
    "st-student-shell-v41",
    "st-student-shell-v42",
    "st-student-shell-v43",
    "st-student-shell-v44",
    "st-student-shell-v45",
    "st-student-shell-v46",
    "st-student-shell-v47",
    "st-student-shell-v48",
    "st-student-shell-v49",
    "st-student-shell-v50",
    "st-student-shell-v51",
    "st-student-shell-v52",
    "st-student-shell-v53",
    "st-student-shell-v54",
    "st-student-shell-v55",
  ]);
  assert.equal(cacheEntries.has("st-student-shell-v51"), false);
  assert.equal(cacheEntries.has("st-student-shell-v52"), false);
  assert.equal(cacheEntries.has("st-student-shell-v53"), false);
  assert.equal(cacheEntries.has("st-student-shell-v54"), false);
  assert.equal(cacheEntries.has("st-student-shell-v55"), false);
  assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/ui/passwordRecovery.js"));
  for (const module of ["ui/countInPresentation", "playback/countInAudio", "playback/countInPlan", "playback/musicXmlMeter", "playback/metronome"]) {
    assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/" + module + ".js"));
  }
  assert.equal(cacheEntries.has("st-student-shell-v43"), false);
  assert.equal(cacheEntries.has("st-student-shell-v44"), false);
  assert.equal(cacheEntries.has("st-student-shell-v45"), false);
  assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/ui/violinDockPresentation.js"));
  assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/playback/playbackPartRouting.js"));
  assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/playback/declaredPartInstruments.js"));
  assert.equal(cacheEntries.has("st-student-shell-v42"), false);
  assert.equal(cacheEntries.has("st-student-shell-v41"), false);
  assert.equal(cacheEntries.has("st-student-shell-v40"), false);
  assert.equal(cacheEntries.has("st-student-shell-v39"), false);
  assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/practice/notationCursorProjection.js"));
  assert.equal(cacheEntries.has("st-student-shell-v35"), false);
  assert.ok(entriesFor("st-student-shell-v56").has("https://student.example/src/assets/pool-fusion-music.svg"));
  assert.equal(claimCalls, 1);
  assert.equal(cacheEntries.has("st-student-shell-v20"), false);
  assert.equal(cacheEntries.has("st-student-shell-v21"), false);
  assert.equal(cacheEntries.has("st-student-shell-v22"), false);
  assert.equal(cacheEntries.has("st-student-shell-v23"), false);
  assert.equal(cacheEntries.has("st-student-shell-v24"), false);
  assert.equal(cacheEntries.has("st-student-shell-v25"), false);
  assert.equal(cacheEntries.has("st-student-shell-v26"), false);
  assert.equal(cacheEntries.has("st-student-shell-v27"), false);
  assert.equal(cacheEntries.has("st-student-shell-v28"), false);
  assert.equal(cacheEntries.has("st-student-shell-v29"), false);
  assert.equal(cacheEntries.has("st-student-shell-v30"), false);
  assert.equal(cacheEntries.has("st-student-shell-v31"), false);
  assert.equal(cacheEntries.has("st-student-shell-v32"), false);
  assert.equal(
    entriesFor("st-student-shell-v18").has(
      "https://student.example/index.html",
    ),
    false,
  );
  assert.equal(
    entriesFor("st-student-shell-v18").has(
      "https://student.example/src/ui/renderStudentApp.js",
    ),
    false,
  );

  const request = {
    method: "GET",
    url: "https://student.example/index.html",
  };
  let responsePromise;
  listeners.get("fetch")({
    request,
    respondWith(promise) {
      responsePromise = promise;
    },
  });

  const response = await responsePromise;
  assert.equal(response.body, "account-presence-usage-shell");

  listeners.get("fetch")({
    request: { method: "GET", url: "https://student.example/src/practice/scoreFollowIndex.js" },
    respondWith(promise) { responsePromise = promise; },
  });
  assert.equal((await responsePromise).body, "current:https://student.example/src/practice/scoreFollowIndex.js");

  const pianoSampleRequest = {
    method: "GET",
    url: "https://raw.githubusercontent.com/Tonejs/audio/efd8296360f9526e379bfbe5c1698ff54d6a1d34/salamander/C4.mp3",
  };
  listeners.get("fetch")({
    request: pianoSampleRequest,
    respondWith(promise) {
      responsePromise = promise;
    },
  });

  const onlineSampleResponse = await responsePromise;
  assert.equal(onlineSampleResponse.body, `sample:${pianoSampleRequest.url}`);
  assert.equal(sampleNetworkCalls, 1);
  assert.equal(
    entriesFor("st-student-samples-v1").has(pianoSampleRequest.url),
    true,
  );

  sampleNetworkOnline = false;
  listeners.get("fetch")({
    request: pianoSampleRequest,
    respondWith(promise) {
      responsePromise = promise;
    },
  });

  const offlineSampleResponse = await responsePromise;
  assert.equal(offlineSampleResponse.body, `sample:${pianoSampleRequest.url}`);
  assert.equal(sampleNetworkCalls, 1);

  sampleNetworkOnline = true;
  sampleCacheWriteFails = true;
  const uncachedPianoSampleRequest = {
    method: "GET",
    url: "https://raw.githubusercontent.com/Tonejs/audio/efd8296360f9526e379bfbe5c1698ff54d6a1d34/salamander/Ds4.mp3",
  };
  listeners.get("fetch")({
    request: uncachedPianoSampleRequest,
    respondWith(promise) {
      responsePromise = promise;
    },
  });

  const quotaLimitedResponse = await responsePromise;
  assert.equal(
    quotaLimitedResponse.body,
    `sample:${uncachedPianoSampleRequest.url}`,
  );
  assert.equal(sampleNetworkCalls, 2);
  assert.equal(
    entriesFor("st-student-samples-v1").has(uncachedPianoSampleRequest.url),
    false,
  );

  sampleCacheWriteFails = false;
  sampleCacheOpenFails = true;
  const unavailableCacheRequest = {
    method: "GET",
    url: "https://raw.githubusercontent.com/Tonejs/audio/efd8296360f9526e379bfbe5c1698ff54d6a1d34/salamander/Fs4.mp3",
  };
  listeners.get("fetch")({
    request: unavailableCacheRequest,
    respondWith(promise) {
      responsePromise = promise;
    },
  });

  const cacheUnavailableResponse = await responsePromise;
  assert.equal(
    cacheUnavailableResponse.body,
    `sample:${unavailableCacheRequest.url}`,
  );
  assert.equal(sampleNetworkCalls, 3);
});

import { createCountInPresentation } from "./countInPresentation.js";
import { createAccountLifecycleCoordinator } from "../account/accountLifecycleCoordinator.js";
import { createAccountUsageSessionReporter } from "../account/accountUsageSessionReporter.js";
import { createAccountServiceConfig } from "../config/accountServiceConfig.js";
import { createSecureDeliveryConfig } from "../config/secureDeliveryConfig.js";
import { createDefaultOfflineInfrastructure } from "../offline/defaultOfflineInfrastructure.js";
import { createForegroundSyncCoordinator } from "../offline/syncCoordinator.js";
import { registerStudentAppServiceWorker } from "../offline/serviceWorkerRegistration.js";
import { createStNotationAdapter } from "../practice/notationAdapter.js";
import { createScoreFollowCoordinator } from "../practice/scoreFollowCoordinator.js";
import { createViolinFollowCoordinator } from "../practice/violinFollowCoordinator.js";
import { createNotationRuntimeLoader } from "../practice/notationRuntimeLoader.js";
import { createPlaybackPlanResolver } from "../playback/playbackPlanResolver.js";
import { createPianoSampleBank } from "../playback/pianoSampleBank.js";
import { createWebAudioPianoEngine } from "../playback/webAudioPianoEngine.js";
import { createStudentPlaybackPort } from "../playback/studentPlaybackPort.js";
import { createScoreAudioVoiceAdapter } from "../playback/scoreAudioVoiceAdapter.js";
import { createAccountServiceApiClient } from "../providers/accountService/accountServiceApiClient.js";
import { createFirebaseBrowserRuntime } from "../providers/firebase/firebaseBrowserRuntime.js";
import { createStudentAppController } from "./studentAppController.js";
import { createStudent08Composition } from "./student08Composition.js";
import { runInviteActivationIfPresent } from "./inviteBootstrap.js";
import { mountStudentAppPerfA as mountStudentApp } from "./mountStudentAppPerfA.js";
import {
  createStudentPerfAController,
  createStudentPerfAReadService,
  createStudentPerfASharingService,
} from "./studentPerfA.js";
import { createViolinFingerboardPresentation } from "./violinFingerboard.js";

const signInStylesheet = document.createElement("link");
signInStylesheet.rel = "stylesheet";
signInStylesheet.href = "./src/ui/sign-in-fusion-lite.css";
document.head.append(signInStylesheet);

const root = document.querySelector("#app");
const firebaseRuntime = createFirebaseBrowserRuntime();
const inviteHandled = await runInviteActivationIfPresent({
  root,
  authAdapter: firebaseRuntime.authAdapter,
  fetchImpl: globalThis.fetch,
});

async function startStandardStudentApp() {
  const notationRuntimeLoader = createNotationRuntimeLoader({
    bootstrapUrl: "./vendor/st-score-runtime/browser-bootstrap.mjs",
    vendorUrl: "./vendor/st-score-runtime/vendor/opensheetmusicdisplay.min.js",
  });
  const notationAdapter = createStNotationAdapter({ runtimeLoader: notationRuntimeLoader });
  const playbackPlanResolver = createPlaybackPlanResolver();
  const sampleBank = createPianoSampleBank({
    manifestUrl: "./vendor/st-piano/runtime-manifest.json",
  });

  const sampleBankReadiness = sampleBank.initialize().catch(() => false);

  const audioContextSupported =
    typeof (globalThis.AudioContext ?? globalThis.webkitAudioContext) === "function";

  let sharedAudioContext = null;
  const audioContextFactory = () => {
    const AudioContextCtor =
      globalThis.AudioContext ?? globalThis.webkitAudioContext;

    if (sharedAudioContext === null && typeof AudioContextCtor === "function") {
      sharedAudioContext = new AudioContextCtor();
    }
    return sharedAudioContext;
  };

  const scoreAudioVoice = createScoreAudioVoiceAdapter({
    runtime: globalThis.STScoreAudioEngine ?? null,
    audioContextFactory,
  });

  const countIn = createCountInPresentation(root);
  const playbackEngine = createWebAudioPianoEngine({
    countInBars: countIn.countInBars,
    onCountIn: countIn.onCountIn,
    onMeter: countIn.onMeter,
    audioContextFactory,
    audioContextSupported,
    sampleBank,
    scoreAudioVoice,
  });
  const playbackPort = createStudentPlaybackPort({
    playbackPlanResolver,
    engine: playbackEngine,
  });
  const scoreFollowCoordinator =
    createScoreFollowCoordinator({
      notationAdapter,
      playbackPort,
    });
  const violinFingerboardPresentation =
    createViolinFingerboardPresentation({ root });
  const violinFollowCoordinator =
    createViolinFollowCoordinator({
      playbackPort,
      presentationPort: violinFingerboardPresentation,
    });

  let initialSession = null;

  try {
    initialSession = await firebaseRuntime.authAdapter.restoreSession();
  } catch {
    initialSession = null;
  }

  const accountServiceConfig = createAccountServiceConfig();
  const accountUsageReporter = accountServiceConfig.enabled
    ? createAccountUsageSessionReporter({
        apiClient: createAccountServiceApiClient({
          baseUrl: accountServiceConfig.baseUrl,
          getIdToken: () => firebaseRuntime.authAdapter.getIdToken(),
          fetchImpl: globalThis.fetch,
        }),
      })
    : null;
  const accountLifecycle = createAccountLifecycleCoordinator({
    authAdapter: firebaseRuntime.authAdapter,
    presenceWriter: firebaseRuntime.presenceWriter,
    usageReporter: accountUsageReporter,
  });

  void accountLifecycle.handleSession(initialSession).catch(() => {
    // Presence and usage are informational; never block auth or expose provider errors.
  });
  globalThis.addEventListener?.(
    "pagehide",
    () => {
      accountLifecycle.dispose();
    },
    { once: true },
  );

  const offlineInfrastructure = createDefaultOfflineInfrastructure({
    onlineSharingService: firebaseRuntime.sharingService,
  });

  const secureDeliveryConfig = createSecureDeliveryConfig();

  let baseController = null;
  let offlineSessionEpoch = 0;
  let offlineStudentId = initialSession?.studentId ?? null;
  const isOfflineSessionCurrent = (session) =>
    (baseController === null ? initialSession : baseController.getState().session)?.studentId === session?.studentId;

  const student08Composition = createStudent08Composition({
    config: secureDeliveryConfig,
    authAdapter: firebaseRuntime.authAdapter,
    fetchImpl: globalThis.fetch,
    connectivityPort: offlineInfrastructure.connectivityPort,
    offlineRepository: offlineInfrastructure.offlineRepository,
    isSessionCurrent: isOfflineSessionCurrent,
    getSessionEpoch: () => offlineSessionEpoch,
  });

  const perfASharingService = createStudentPerfASharingService(
    offlineInfrastructure.sharingService,
  );
  const perfAReadService = createStudentPerfAReadService(
    student08Composition.student08ReadService,
  );

  const syncCoordinator =
    secureDeliveryConfig.enabled &&
    offlineInfrastructure.offlineRepository !== null
      ? createForegroundSyncCoordinator({
          offlineRepository: offlineInfrastructure.offlineRepository,
          publicationStatusService: firebaseRuntime.sharingService,
          secureDeliveryStatusService:
            student08Composition.secureDeliveryStatusService,
          getCachedAccessRefs: (args) => student08Composition.student08ReadService?.listCachedAccessRefs?.(args) ?? [],
          isSessionCurrent: isOfflineSessionCurrent,
          getSessionEpoch: () => offlineSessionEpoch,
        })
      : null;

  baseController = createStudentAppController({
    sharingService: perfASharingService,
    student08ReadService: perfAReadService,
    initialSession,
    notationAdapter,
    playbackPort,
    syncCoordinator,
  });

  const controller = createStudentPerfAController({
    controller: baseController,
    readService: perfAReadService,
    sharingService: perfASharingService,
  });

  const mounted = mountStudentApp({
    countIn, playbackPort,
    root,
    controller,
    notationAdapter,
    scoreFollowCoordinator,
    violinFollowCoordinator,
    connectivityPort: offlineInfrastructure.connectivityPort,
    requestAccountRecovery(email) {
      return firebaseRuntime.authAdapter.requestAccountRecovery(email);
    },
    requestSignIn(credentials) {
      return firebaseRuntime.authAdapter.signIn(credentials);
    },
    requestSignOut() {
      return firebaseRuntime.authAdapter.signOut();
    },
  });

  // A practice opened while the manifest was pending needs its capability refreshed.
  void sampleBankReadiness.then(async (ready) => {
    if (ready !== true) return;
    await controller.recoverActivePracticePlayback();
    await mounted.render();
  }).catch(() => {});

  firebaseRuntime.authAdapter.subscribe((session) => {
    const offlineSessionChanged = offlineStudentId !== (session?.studentId ?? null);
    if (offlineSessionChanged) {
      offlineSessionEpoch += 1;
      offlineStudentId = session?.studentId ?? null;
    }
    void accountLifecycle.handleSession(session).catch(() => {
      // Presence and usage are informational; never block auth or expose provider errors.
    });
    const currentSession = controller.getState().session;

    if (session === null) {
      if (currentSession !== null) {
        controller.signOut();
        void mounted.render().catch(() => {});
      }
      return;
    }

    if (currentSession?.studentId !== session.studentId) {
      controller.attachSession(session);
      void mounted.render().catch(() => {});
    }
    if (offlineSessionChanged) void mounted.revalidateOfflineSession?.()?.catch(() => {});
  });
}

if (!inviteHandled) {
  await startStandardStudentApp();
}

registerStudentAppServiceWorker().catch(() => {});

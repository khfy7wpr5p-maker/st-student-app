import { requestRecovery } from "./passwordRecovery.js";
import { createPieceWorkspacePresentation } from "./pieceWorkspacePresentation.js";
import { createViolinDockPresentation } from "./violinDockPresentation.js";
import { CONNECTIVITY_STATES } from "../offline/connectivityPort.js";
import { PRACTICE_CAPABILITY_STATES } from "../practice/practiceCapabilities.js";
import { ensureNotationViewBoxes, fitNotationViewport } from "../practice/notationViewport.js";
import { STUDENT_APP_SCREENS } from "./studentAppController.js";
import { renderStudentApp, statusText } from "./renderStudentApp.js";
import { dispatchStudentAppAction } from "./shellActions.js";

function practicePresentationKey(state) {
  if (
    state.screen === STUDENT_APP_SCREENS.PRACTICE &&
    state.practice !== null
  ) {
    return `practice:${state.practice.packageId}`;
  }

  if (
    state.screen === STUDENT_APP_SCREENS.PIECE_WORKSPACE &&
    state.pieceWorkspace?.score?.practice !== null &&
    state.pieceWorkspace?.score?.practice !== undefined
  ) {
    return `piece:${state.pieceWorkspace.pieceAssignmentId}:score:${state.pieceWorkspace.score.practice.packageId}`;
  }

  return state.screen;
}

function practiceForState(state) {
  if (state.screen === STUDENT_APP_SCREENS.PRACTICE) {
    return state.practice;
  }

  if (state.screen === STUDENT_APP_SCREENS.PIECE_WORKSPACE) {
    return state.pieceWorkspace?.score?.practice ?? null;
  }

  return null;
}

function isNotationCapability(value) {
  return Object.values(PRACTICE_CAPABILITY_STATES).includes(value);
}

function statusForActionError(action, error) {
  if (action !== "show-my-work") {
    return "İşlem tamamlanamadı.";
  }

  const code =
    typeof error?.code === "string" ? error.code.toLowerCase() : "";
  const message =
    typeof error?.message === "string" ? error.message.toLowerCase() : "";

  if (
    code.includes("permission-denied") ||
    message.includes("insufficient permissions") ||
    message.includes("permission denied")
  ) {
    return "Kişisel çalışmalar için erişim izni reddedildi.";
  }

  const manifestFieldDiagnostics = [
    ["firestore packageid", "packageId"],
    ["packageid must", "packageId"],
    ["firestore publication title", "title"],
    ["scope mismatch", "scope"],
    ["publishedat must", "publishedAt"],
    ["publication id mismatch", "publicationId"],
    ["recipient mismatch", "recipientStudentId"],
  ];

  for (const [needle, fieldName] of manifestFieldDiagnostics) {
    if (message.includes(needle)) {
      return `Kişisel çalışma: ${fieldName} alanı eksik veya hatalı.`;
    }
  }

  if (message.includes("firestore publication")) {
    return "Kişisel çalışma kaydı eksik veya uyumsuz.";
  }

  return "Kişisel çalışmalar okunamadı.";
}

function focusedActionIdentity(root) {
  const activeElement = root.ownerDocument?.activeElement;

  if (
    activeElement === null ||
    activeElement === undefined ||
    root.contains?.(activeElement) !== true
  ) {
    return null;
  }

  const action = activeElement.dataset?.action;

  if (typeof action !== "string" || action.length === 0) {
    return null;
  }

  return Object.freeze({
    action,
    publicationId: activeElement.dataset?.publicationId ?? null,
    poolItemId: activeElement.dataset?.poolItemId ?? null,
    assignmentId: activeElement.dataset?.assignmentId ?? null,
    assignmentState: activeElement.dataset?.assignmentState ?? null,
  });
}

function restoreFocusedAction(root, identity) {
  if (identity === null) {
    return;
  }

  const controls = root.querySelectorAll?.("[data-action]");

  if (controls === null || controls === undefined) {
    return;
  }

  const match = [...controls].find(
    (control) =>
      control.dataset?.action === identity.action &&
      (control.dataset?.publicationId ?? null) === identity.publicationId &&
      (control.dataset?.poolItemId ?? null) === identity.poolItemId &&
      (control.dataset?.assignmentId ?? null) === identity.assignmentId &&
      (control.dataset?.assignmentState ?? null) === identity.assignmentState,
  );

  if (typeof match?.focus !== "function") {
    return;
  }

  try {
    match.focus({ preventScroll: true });
  } catch {
    match.focus();
  }
}

function synchronizeNotationRootSemantics(currentRoot, replacementRoot) {
  for (const name of ["role", "aria-label"]) {
    const value = replacementRoot.getAttribute?.(name);

    if (value === null) {
      currentRoot.removeAttribute?.(name);
    } else if (value !== undefined) {
      currentRoot.setAttribute?.(name, value);
    }
  }
}

export function mountStudentApp({
  root,
  controller,
  requestSignIn,
  requestAccountRecovery,
  requestSignOut,
  notationAdapter = null,
  scoreFollowCoordinator = null,
  violinFollowCoordinator = null,
  connectivityPort = null,
  countIn = null,
  playbackPort = null,
}) {
  if (
    root === null ||
    typeof root !== "object" ||
    typeof root.addEventListener !== "function"
  ) {
    throw new TypeError("student app root element is required");
  }

  const piecePresentation = createPieceWorkspacePresentation(root);
  const violinDock = createViolinDockPresentation({ root });
  let status = "";
  let connectivityState =
    connectivityPort?.getState?.() === CONNECTIVITY_STATES.OFFLINE
      ? CONNECTIVITY_STATES.OFFLINE
      : connectivityPort?.getState?.() === CONNECTIVITY_STATES.ONLINE
        ? CONNECTIVITY_STATES.ONLINE
        : null;
  let unsubscribeConnectivity = () => {};
  let lastMarkup = null;
  let lastSignInStatus = null;
  let lastPresentationKey = null;
  let domGeneration = 0;
  let activeNotationKey = null;
  let activeNotationPresentationKey = null;
  let activeRenderEvidence = null;
  let activeScoreFollowKey = null;
  let activeViolinFollowKey = null;
  let persistentNotationRoot = null;
  let lifecycle = Promise.resolve();
  let destroyed = false;

  function paint() {
    const state = controller.getState();
    const markup = renderStudentApp(state, {
      signInAvailable: typeof requestSignIn === "function",
      recoveryAvailable: typeof requestAccountRecovery === "function",
      status,
      connectivityState,
    });
    const presentationKey = practicePresentationKey(state);

    // A network transition must not detach an in-flight recovery form.
    const sameLogin = state.screen === STUDENT_APP_SCREENS.SIGN_IN &&
      presentationKey === lastPresentationKey && status === lastSignInStatus;
    const badge = sameLogin && markup !== lastMarkup && root.querySelector?.(".app-status");
    if (badge) {
      badge.textContent = statusText(status, connectivityState);
      lastMarkup = markup;
    }

    if (
      markup !== lastMarkup ||
      presentationKey !== lastPresentationKey
    ) {
      lastSignInStatus = state.screen === STUDENT_APP_SCREENS.SIGN_IN ? status : null;
      piecePresentation.captureScroll();
      violinDock.captureScroll();
      const samePresentation = presentationKey === lastPresentationKey;
      const focusIdentity = samePresentation ? focusedActionIdentity(root) : null;
      const oldInput = samePresentation && state.screen === STUDENT_APP_SCREENS.WORK_REQUEST
        ? root.querySelector?.("[data-work-request-title]") : null;
      const inputFocus = oldInput && root.ownerDocument?.activeElement === oldInput
        ? { start: oldInput.selectionStart, end: oldInput.selectionEnd, direction: oldInput.selectionDirection }
        : null;

      const liveNotationRoot = root.querySelector?.("#st-score-root") ?? null;

      if (persistentNotationRoot === null && liveNotationRoot !== null) {
        persistentNotationRoot = liveNotationRoot;
      }

      if (
        liveNotationRoot !== null &&
        liveNotationRoot === persistentNotationRoot
      ) {
        try {
          if (typeof liveNotationRoot.remove === "function") {
            liveNotationRoot.remove();
          } else {
            liveNotationRoot.parentNode?.removeChild?.(liveNotationRoot);
          }
        } catch {
          // Repaint still proceeds; notation capability remains independently degradable.
        }
      }

      root.innerHTML = markup;

      const replacementNotationRoot = root.querySelector?.("#st-score-root") ?? null;

      if (replacementNotationRoot !== null) {
        if (persistentNotationRoot === null) {
          persistentNotationRoot = replacementNotationRoot;
        } else if (replacementNotationRoot !== persistentNotationRoot) {
          synchronizeNotationRootSemantics(
            persistentNotationRoot,
            replacementNotationRoot,
          );

          if (typeof replacementNotationRoot.replaceWith === "function") {
            replacementNotationRoot.replaceWith(persistentNotationRoot);
          } else if (typeof replacementNotationRoot.parentNode?.replaceChild === "function") {
            replacementNotationRoot.parentNode.replaceChild(
              persistentNotationRoot,
              replacementNotationRoot,
            );
          }
        }
      }

      // Reopen retained detail before focusing its replacement controls.
      violinDock.synchronize(presentationKey);
      restoreFocusedAction(root, focusIdentity);
      if (inputFocus) {
        const input = root.querySelector?.("[data-work-request-title]");
        input?.focus?.({ preventScroll: true });
        input?.setSelectionRange?.(inputFocus.start, inputFocus.end, inputFocus.direction);
      }
      lastMarkup = markup;
      lastPresentationKey = presentationKey;
      domGeneration += 1;
      piecePresentation.synchronize(state);
    }
    countIn?.synchronize(controller, playbackPort);
    return Object.freeze({
      state,
      generation: domGeneration,
    });
  }

  function targetInsidePersistentNotation(target) {
    if (
      persistentNotationRoot === null ||
      target === null ||
      target === undefined
    ) {
      return false;
    }

    if (target === persistentNotationRoot) {
      return true;
    }

    try {
      if (
        typeof persistentNotationRoot.contains === "function" &&
        persistentNotationRoot.contains(target)
      ) {
        return true;
      }
    } catch {
      // Fall through to the bounded closest check.
    }

    try {
      return (
        target.closest?.("#st-score-root") ===
        persistentNotationRoot
      );
    } catch {
      return false;
    }
  }

  async function clearScoreFollow() {
    if (activeScoreFollowKey === null) {
      return;
    }

    activeScoreFollowKey = null;
    if (
      typeof scoreFollowCoordinator?.clear ===
      "function"
    ) {
      try {
        await scoreFollowCoordinator.clear();
      } catch {
        // Follow presentation is independently degradable.
      }
    }
  }

  async function clearViolinFollow() {
    if (activeViolinFollowKey === null) {
      return;
    }

    activeViolinFollowKey = null;
    if (
      typeof violinFollowCoordinator?.clear ===
      "function"
    ) {
      try {
        await violinFollowCoordinator.clear();
      } catch {
        // Violin presentation is independently degradable.
      }
    }
  }

  async function synchronizeViolinFollow({
    state,
    generation,
  }) {
    if (
      violinFollowCoordinator === null ||
      typeof violinFollowCoordinator?.bind !==
        "function"
    ) {
      return;
    }

    const practice = practiceForState(state);
    const pieceScoreSelected =
      state.screen !== STUDENT_APP_SCREENS.PIECE_WORKSPACE ||
      state.pieceWorkspace?.selectedView === "SCORE";

    if (
      practice === null ||
      pieceScoreSelected !== true ||
      practice.capabilities?.violin !==
        PRACTICE_CAPABILITY_STATES.AVAILABLE ||
      practice.violin === null ||
      typeof practice.violin !== "object" ||
      typeof practice.violin.targetPartId !== "string" ||
      practice.violin.targetPartId.length === 0
    ) {
      await clearViolinFollow();
      return;
    }

    let followSource = null;
    try {
      followSource =
        controller.getScoreFollowSource?.() ??
        null;
    } catch {
      followSource = null;
    }

    if (
      followSource === null ||
      typeof followSource !== "object" ||
      followSource.sourceId !== practice.packageId ||
      followSource.pkg?.packageId !== practice.packageId ||
      typeof followSource.musicXml !== "string" ||
      followSource.musicXml.length === 0
    ) {
      await clearViolinFollow();
      return;
    }

    if (!currentPracticeMatches(state, generation)) {
      return;
    }

    const followKey =
      `${practicePresentationKey(state)}:${followSource.sourceId}:${generation}`;
    if (activeViolinFollowKey === followKey) {
      return;
    }

    await clearViolinFollow();

    if (!currentPracticeMatches(state, generation)) {
      return;
    }

    let bound = false;
    try {
      bound =
        violinFollowCoordinator.bind({
          pkg: followSource.pkg,
          sourceId: followSource.sourceId,
          musicXml: followSource.musicXml,
          targetPartId:
            practice.violin.targetPartId,
          ...(practice.violin.stringLengthMm ===
          undefined
            ? {}
            : {
                stringLengthMm:
                  practice.violin.stringLengthMm,
              }),
        }) === true;
    } catch {
      bound = false;
    }

    if (
      bound &&
      currentPracticeMatches(state, generation)
    ) {
      activeViolinFollowKey = followKey;
    } else if (bound) {
      try {
        await violinFollowCoordinator.clear?.();
      } catch {
        // Stale violin binding is abandoned.
      }
    }
  }

  async function synchronizeScoreFollow({
    state,
    renderSource,
    generation,
    renderKey,
    renderEvidence,
  }) {
    if (
      scoreFollowCoordinator === null ||
      typeof scoreFollowCoordinator?.bind !==
        "function"
    ) {
      return;
    }

    let followSource = null;
    try {
      followSource =
        controller.getScoreFollowSource?.() ??
        null;
    } catch {
      followSource = null;
    }

    if (
      followSource === null ||
      renderSource === null ||
      renderSource.sourceId !==
        followSource.sourceId ||
      renderEvidence === null ||
      typeof renderEvidence !== "object" ||
      renderEvidence.sourceId !==
        followSource.sourceId ||
      typeof renderEvidence.renderEpoch !==
        "string" ||
      renderEvidence.renderEpoch.length === 0
    ) {
      await clearScoreFollow();
      return;
    }

    if (!currentPracticeMatches(state, generation)) {
      return;
    }

    const followKey =
      `${renderKey}:${renderEvidence.renderEpoch}`;
    if (activeScoreFollowKey === followKey) {
      return;
    }

    await clearScoreFollow();

    if (!currentPracticeMatches(state, generation)) {
      return;
    }

    let bound = false;
    try {
      bound =
        scoreFollowCoordinator.bind({
          pkg: followSource.pkg,
          sourceId: followSource.sourceId,
          musicXml: followSource.musicXml,
          onPlaying: violinDock.setPlaying,
          renderEvidence,
        }) === true;
    } catch {
      bound = false;
    }

    if (
      bound &&
      currentPracticeMatches(state, generation)
    ) {
      activeScoreFollowKey = followKey;
    } else if (bound) {
      try {
        await scoreFollowCoordinator.clear?.();
      } catch {
        // Stale follow binding is abandoned.
      }
    }
  }

  async function disposeActiveNotation() {
    await clearScoreFollow();

    if (activeNotationKey === null) {
      activeRenderEvidence = null;
      return;
    }

    activeNotationKey = null;
    activeNotationPresentationKey = null;
    activeRenderEvidence = null;

    if (typeof notationAdapter?.dispose === "function") {
      try {
        await notationAdapter.dispose();
      } catch {
        // Student-facing state remains bounded even if a custom adapter fails.
      }
    }
  }

  function currentPracticeMatches(state, generation) {
    const current = controller.getState();
    const currentPractice = practiceForState(current);
    const requestedPractice = practiceForState(state);

    return (
      currentPractice !== null &&
      requestedPractice !== null &&
      practicePresentationKey(current) === practicePresentationKey(state) &&
      currentPractice.packageId === requestedPractice.packageId &&
      domGeneration === generation
    );
  }

  function updateNotationCapability(capability) {
    const normalized = isNotationCapability(capability)
      ? capability
      : PRACTICE_CAPABILITY_STATES.ERROR;

    controller.setNotationCapability(normalized);
    paint();
  }

  async function synchronizeNotation({ state, renderSource, generation }) {
    const practice = practiceForState(state);

    if (
      state.screen ===
        STUDENT_APP_SCREENS.PIECE_WORKSPACE &&
      state.pieceWorkspace?.selectedView ===
        "CHORDS"
    ) {
      await clearScoreFollow();
      return;
    }

    if (
      practice === null ||
      practice.capabilities?.notation !==
        PRACTICE_CAPABILITY_STATES.AVAILABLE
    ) {
      await disposeActiveNotation();
      return;
    }

    if (!currentPracticeMatches(state, generation)) {
      return;
    }

    if (
      notationAdapter === null ||
      typeof notationAdapter.render !== "function" ||
      typeof notationAdapter.dispose !== "function"
    ) {
      await disposeActiveNotation();
      if (currentPracticeMatches(state, generation)) {
        updateNotationCapability(PRACTICE_CAPABILITY_STATES.UNAVAILABLE);
      }
      return;
    }

    const presentationKey =
      practicePresentationKey(state);
    const renderKey =
      `${presentationKey}:${renderSource?.sourceId ?? "missing"}`;

    const notationRootHasObservableChildren =
      persistentNotationRoot !== null &&
      (
        persistentNotationRoot.childNodes !== undefined ||
        persistentNotationRoot.children !== undefined
      );
    const notationRootHasContent =
      persistentNotationRoot !== null &&
      (
        !notationRootHasObservableChildren ||
        persistentNotationRoot.childNodes?.length > 0 ||
        persistentNotationRoot.children?.length > 0
      );

    if (
      activeNotationKey === renderKey &&
      notationRootHasContent
    ) {
      await synchronizeScoreFollow({
        state,
        renderSource,
        generation,
        renderKey,
        renderEvidence: activeRenderEvidence,
      });
      return;
    }

    if (
      activeNotationKey !== null &&
      activeNotationPresentationKey !==
        presentationKey
    ) {
      await disposeActiveNotation();
    }

    if (
      renderSource === null ||
      renderSource?.kind !== "musicxml" ||
      typeof renderSource.musicXml !== "string"
    ) {
      if (currentPracticeMatches(state, generation)) {
        updateNotationCapability(PRACTICE_CAPABILITY_STATES.ERROR);
      }
      return;
    }

    await clearScoreFollow();
    activeRenderEvidence = null;

    let result;

    try {
      result = await notationAdapter.render({
        musicXml: renderSource.musicXml,
        sourceId: renderSource.sourceId,
      });
    } catch {
      result = {
        capability: PRACTICE_CAPABILITY_STATES.ERROR,
      };
    }

    if (!currentPracticeMatches(state, generation)) {
      if (result?.capability === PRACTICE_CAPABILITY_STATES.AVAILABLE) {
        try {
          await notationAdapter.dispose();
        } catch {
          // Stale presentation is abandoned without surfacing internals.
        }
      }
      return;
    }

    const capability = isNotationCapability(result?.capability)
      ? result.capability
      : PRACTICE_CAPABILITY_STATES.ERROR;

    if (capability === PRACTICE_CAPABILITY_STATES.AVAILABLE) {
      try {
        if (state.screen === STUDENT_APP_SCREENS.PIECE_WORKSPACE) {
          ensureNotationViewBoxes(persistentNotationRoot);
        }
        fitNotationViewport(persistentNotationRoot, {
          viewportWidth: root.ownerDocument?.defaultView?.innerWidth,
        });
      } catch {
        // Viewport fitting is presentation-only.
      }
      activeNotationKey = renderKey;
      activeNotationPresentationKey =
        presentationKey;
      activeRenderEvidence =
        result?.evidence ?? null;
      await synchronizeScoreFollow({
        state,
        renderSource,
        generation,
        renderKey,
        renderEvidence: activeRenderEvidence,
      });
      return;
    }

    activeNotationKey = null;
    activeRenderEvidence = null;
    await clearScoreFollow();

    const tabRenderFailed =
      state.screen ===
        STUDENT_APP_SCREENS.PIECE_WORKSPACE &&
      state.pieceWorkspace?.selectedView ===
        "TAB";

    if (!tabRenderFailed) {
      updateNotationCapability(capability);
    }
  }

  function render() {
    if (destroyed) {
      return lifecycle;
    }

    const snapshot = paint();
    const renderSource =
      snapshot.state.screen === STUDENT_APP_SCREENS.PRACTICE ||
      snapshot.state.screen === STUDENT_APP_SCREENS.PIECE_WORKSPACE
        ? controller.getPracticeRenderSource?.() ?? null
        : null;

    const renderPromise = lifecycle.then(async () => {
      await synchronizeNotation({
        state: snapshot.state,
        renderSource,
        generation: snapshot.generation,
      });

      const currentState = controller.getState();
      await synchronizeViolinFollow({
        state: currentState,
        generation: domGeneration,
      });
    });

    // Keep later rendering and teardown usable while preserving this
    // render's rejection for callers that explicitly await it.
    lifecycle = renderPromise.catch(() => {});
    return renderPromise;
  }

  async function onClick(event) {
    const actionElement =
      event.target?.closest?.("[data-action]");

    if (
      actionElement === null ||
      actionElement === undefined
    ) {
      if (
        typeof scoreFollowCoordinator
          ?.handlePoint === "function" &&
        targetInsidePersistentNotation(
          event.target,
        )
      ) {
        try {
          await scoreFollowCoordinator
            .handlePoint({
              clientX: event.clientX,
              clientY: event.clientY,
            });
        } catch {
          // Score interaction failure must not repaint or expose internals.
        }
      }
      return;
    }

    if (!root.contains(actionElement)) {
      return;
    }

    const action = actionElement.dataset.action;
    if (actionElement.disabled === true) return;
    if (action === "reset-password") {
      if (controller.getState().screen === STUDENT_APP_SCREENS.SIGN_IN) {
        await requestRecovery(root, actionElement, requestAccountRecovery);
      }
      return;
    }
    if (action === 'toggle-violin-detail') { violinDock.toggleDetail(); return; }
    if (action === 'close-violin-detail') { violinDock.closeDetail(); return; }
    if (action === "toggle-piece-focus") {
      piecePresentation.toggle();
      return;
    }
    if (["decrease-piece-notation", "increase-piece-notation", "fit-piece-notation"].includes(action)) {
      piecePresentation.resizeNotation(action);
      return;
    }
    if (action === "submit-work-request") event.preventDefault?.();
    const publicationId = actionElement.dataset.publicationId;
    const poolItemId = actionElement.dataset.poolItemId;
    const assignmentId = actionElement.dataset.assignmentId;
    const assignmentState = actionElement.dataset.assignmentState;
    const pieceAssignmentId =
      actionElement.dataset.pieceAssignmentId;
    const pieceView =
      actionElement.dataset.pieceView;
    const workRequestTitle =
      action === "submit-work-request"
        ? root.querySelector?.("[data-work-request-title]")?.value
        : undefined;
    const scrollPosition =
      action === "open-piece"
        ? root.ownerDocument?.defaultView?.scrollY
        : undefined;

    const tempoBpm =
      action === "set-practice-tempo"
        ? Number(root.querySelector?.("[data-practice-tempo]")?.value)
        : undefined;

    const repeatEnabled =
      action === "set-measure-repeat"
        ? Boolean(actionElement.checked)
        : undefined;

    const credentials =
      action === "request-sign-in"
        ? Object.freeze({
            email:
              root.querySelector?.("[data-sign-in-email]")?.value ?? "",
            password:
              root.querySelector?.("[data-sign-in-password]")?.value ?? "",
          })
        : undefined;

    try {
      status = "";
      const result = dispatchStudentAppAction({
        action,
        publicationId,
        poolItemId,
        assignmentId,
        assignmentState,
        pieceAssignmentId,
        pieceView,
        workRequestTitle,
        scrollPosition,
        tempoBpm,
        repeatEnabled,
        credentials,
        controller,
        requestSignIn,
        requestSignOut,
      });
      if (action === "show-work-request" || action === "submit-work-request" || action === "refresh-work-request-pool") paint();
      const formId = controller.getState().workRequestFormId;
      await result;
      if (controller.getState().screen === STUDENT_APP_SCREENS.WORK_REQUEST &&
          controller.getState().workRequestFormId === formId &&
          (action === "show-work-request" || (action === "submit-work-request" && controller.getState().workRequestStatus === "success"))) {
        const loading = controller.loadWorkRequestPool?.();
        paint();
        await loading;
      }
    } catch (error) {
      status = statusForActionError(action, error);
    }

    return render();
  }

  function onInput(event) {
    if (countIn && event.target?.matches?.("[data-metronome]")) {
      countIn.selectMetronome(event.target.value, playbackPort);
      return;
    }
    if (countIn && event.target?.matches?.("[data-count-bars]")) {
      countIn.select(event.target.value);
      countIn.synchronize(controller, playbackPort);
      return;
    }
    if (event.target?.matches?.("[data-work-request-title]") && root.contains(event.target)) {
      controller.setWorkRequestDraft?.(event.target.value);
    }
  }

  function onSubmit(event) {
    if (!event.target?.matches?.("[data-work-request-form]")) return;
    event.preventDefault();
    const button = event.target.querySelector?.('[data-action="submit-work-request"]');
    if (button) return onClick({ target: button, preventDefault() {} });
  }

  function onConnectivityChange(nextState, recoverPlayback = true) {
    if (destroyed) {
      return;
    }

    connectivityState =
      nextState === CONNECTIVITY_STATES.OFFLINE
        ? CONNECTIVITY_STATES.OFFLINE
        : nextState === CONNECTIVITY_STATES.ONLINE
          ? CONNECTIVITY_STATES.ONLINE
          : connectivityState;

    const beforeSync = controller.getState();
    let syncResult;

    if (
      connectivityState === CONNECTIVITY_STATES.ONLINE &&
      typeof controller.synchronizeOffline === "function"
    ) {
      try {
        syncResult = controller.synchronizeOffline();
      } catch {
        syncResult = null;
      }
    }

    return Promise.resolve(syncResult)
      .catch(() => null)
      .then(async () => {
        const current = controller.getState();
        if (!destroyed && connectivityState === CONNECTIVITY_STATES.ONLINE &&
            beforeSync.screen === STUDENT_APP_SCREENS.MY_WORK &&
            current.screen === STUDENT_APP_SCREENS.MY_WORK &&
            beforeSync.session?.studentId === current.session?.studentId &&
            beforeSync.assignmentState === current.assignmentState &&
            !controller.isNavigationPending?.() && typeof controller.showMyWork === "function") {
          await controller.showMyWork(current.assignmentState);
        }
      })
      .catch(() => null)
      .then(() => {
        if (
          !recoverPlayback || destroyed ||
          connectivityState !==
            CONNECTIVITY_STATES.ONLINE ||
          typeof controller
            .recoverActivePracticePlayback !==
            "function"
        ) {
          return null;
        }

        try {
          return controller
            .recoverActivePracticePlayback();
        } catch {
          return null;
        }
      })
      .catch(() => null)
      .finally(() => {
        if (!destroyed && (recoverPlayback || controller.getState().screen === STUDENT_APP_SCREENS.MY_WORK)) {
          return render();
        }
      })
      .catch(() => {});
  }

  function revalidateOfflineSession() {
    if (controller.getState().session && connectivityState === CONNECTIVITY_STATES.ONLINE) {
      return onConnectivityChange(CONNECTIVITY_STATES.ONLINE, false);
    }
    return Promise.resolve();
  }

  if (typeof connectivityPort?.subscribe === "function") {
    try {
      unsubscribeConnectivity =
        connectivityPort.subscribe(onConnectivityChange);
    } catch {
      unsubscribeConnectivity = () => {};
    }
  }

  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  root.addEventListener("submit", onSubmit);
  void render().catch(() => {});
  void revalidateOfflineSession();

  return Object.freeze({
    render,
    revalidateOfflineSession,

    destroy() {
      if (destroyed) {
        return lifecycle;
      }

      destroyed = true;
      piecePresentation.dispose();
      root.removeEventListener("click", onClick);
      violinDock.dispose();
      root.removeEventListener("input", onInput);
      root.removeEventListener("submit", onSubmit);

      try {
        controller.disposeActivePractice?.();
      } catch {
        // Playback teardown cannot block final Student App cleanup.
      }

      try {
        unsubscribeConnectivity();
      } catch {
        // Connectivity teardown cannot block Student App cleanup.
      }
      unsubscribeConnectivity = () => {};

      lifecycle = lifecycle.then(async () => {
        await disposeActiveNotation();
        if (
          typeof scoreFollowCoordinator?.dispose ===
          "function"
        ) {
          try {
            await scoreFollowCoordinator.dispose();
          } catch {
            // Final follow teardown cannot block app cleanup.
          }
        }
        if (
          typeof violinFollowCoordinator?.dispose ===
          "function"
        ) {
          try {
            await violinFollowCoordinator.dispose();
          } catch {
            // Final violin follow teardown cannot block app cleanup.
          }
        }
        activeScoreFollowKey = null;
        activeViolinFollowKey = null;
        lastMarkup = null;
        lastPresentationKey = null;
        persistentNotationRoot = null;
      });

      return lifecycle;
    },
  });
}

import { recoveryMarkup, requestRecovery } from "./passwordRecovery.js";
import { escapeHtml } from "./escapeHtml.js";

function statusMarkup(status) {
  if (typeof status !== "string" || status.length === 0) {
    return '<div class="app-status" role="status" aria-live="polite"></div>';
  }

  return `<div class="app-status" role="status" aria-live="polite">${escapeHtml(status)}</div>`;
}

function invitedEmailField(email) {
  return `
    <label>
      Davet edilen e-posta
      <input
        type="email"
        data-sign-in-email
        value="${escapeHtml(email ?? "")}"
        readonly
        aria-readonly="true"
        autocomplete="email"
      >
    </label>
  `;
}

export function renderInviteActivation(state, { status = "", recoveryAvailable = false } = {}) {
  const phase = state?.phase ?? "ERROR";

  if (phase === "ACTIVE") {
    return `
      <div class="student-app">
        ${statusMarkup(status)}
        <section aria-labelledby="page-title">
          <h1 id="page-title">Davet kabul edildi</h1>
          <p>Öğrenci hesabın öğretmeninle güvenli şekilde bağlandı.</p>
          <button type="button" data-action="continue-student-app">ST Student’a Devam Et</button>
        </section>
      </div>
    `;
  }

  if (phase === "AUTHENTICATED_PENDING_ACTIVATION") {
    return `
      <div class="student-app">
        ${statusMarkup(status)}
        <section aria-labelledby="page-title">
          <h1 id="page-title">Öğrenci Daveti</h1>
          <p>Davet etkinleştirilemedi. Hesabın açık; yalnız bağlantıyı tekrar deneyebilirsin.</p>
          ${invitedEmailField(state?.email)}
          <button type="button" data-action="request-sign-in">Daveti Tekrar Dene</button>
        </section>
      </div>
    `;
  }

  if (phase === "READY") {
    const createMode = state?.accountMode === "CREATE";
    const actionText = createMode
      ? "Hesap Oluştur ve Daveti Kabul Et"
      : "Giriş Yap ve Daveti Kabul Et";
    const autocomplete = createMode ? "new-password" : "current-password";

    return `
      <div class="student-app">
        ${statusMarkup(status)}
        <section aria-labelledby="page-title">
          <h1 id="page-title">Öğrenci Daveti</h1>
          <p>${createMode ? "Hesabını oluştur ve öğretmen davetini kabul et." : "Mevcut hesabınla giriş yap ve öğretmen davetini kabul et."}</p>
          ${invitedEmailField(state?.email)}
          <label>
            Şifre
            <input
              type="password"
              data-sign-in-password
              data-invite-secret
              autocomplete="${autocomplete}"
            >
          </label>
          <button type="button" data-action="request-sign-in">${actionText}</button>
          ${!createMode && recoveryAvailable ? recoveryMarkup({ invited: true }) : ""}
        </section>
      </div>
    `;
  }

  return renderInviteUnavailable();
}

export function renderInviteUnavailable({ invalid = false, retry = false } = {}) {
  return `
    <div class="student-app">
      <div class="app-status" role="status" aria-live="polite"></div>
      <section aria-labelledby="page-title">
        <h1 id="page-title">Öğrenci Daveti</h1>
        <p>${invalid
          ? "Bu davet bağlantısı artık kullanılamıyor. İlk kez katılıyorsan öğretmeninden yeni bir bağlantı iste."
          : "Davet servisi şu anda kullanılamıyor."}</p>
        ${retry ? '<button type="button" data-action="retry-invitation">Tekrar dene</button>' : ""}
        <p>Hesabın varsa mevcut e-posta adresinle giriş yapabilirsin.</p>
        <a href="./">Giriş ekranına dön</a>
      </section>
    </div>
  `;
}

export function mountInviteActivation({
  root,
  flow,
  requestAccountRecovery,
  onContinue = () => globalThis.location?.reload?.(),
} = {}) {
  if (
    root === null ||
    typeof root !== "object" ||
    typeof root.addEventListener !== "function" ||
    typeof flow?.resolve !== "function" ||
    typeof flow?.activate !== "function" ||
    typeof flow?.getState !== "function"
  ) {
    throw new TypeError("invite activation mount seam is incomplete");
  }

  let status = "";
  let destroyed = false;

  function render() {
    if (!destroyed) {
      root.innerHTML = renderInviteActivation(flow.getState(), {
        status, recoveryAvailable: typeof requestAccountRecovery === "function",
      });
    }
  }

  let resolving = false;
  async function start() {
    if (resolving || destroyed) return;
    resolving = true;
    try {
      await flow.resolve();
      status = "";
      render();
    } catch (error) {
      if (!destroyed) {
        const invalid = ["INVALID_REQUEST", "NOT_FOUND", "CONFLICT"].includes(error?.code);
        root.innerHTML = renderInviteUnavailable({ invalid, retry: !invalid });
      }
    } finally {
      resolving = false;
    }
  }

  async function onClick(event) {
    const actionElement = event?.target?.closest?.("[data-action]");
    if (actionElement === null || actionElement === undefined || !root.contains(actionElement)) {
      return;
    }

    const action = actionElement.dataset?.action;
    if (action === "retry-invitation") {
      actionElement.disabled = true;
      return start();
    }
    if (action === "reset-password") {
      const state = flow.getState();
      if (state.phase === "READY" && state.accountMode === "SIGN_IN" && state.email) {
        await requestRecovery(root, actionElement, requestAccountRecovery, state.email);
      }
      return;
    }
    if (action === "continue-student-app") {
      onContinue();
      return;
    }
    if (action !== "request-sign-in") {
      return;
    }

    const secretInput = root.querySelector?.("[data-invite-secret]") ?? null;
    const secret = secretInput?.value ?? "";
    if (secretInput !== null) {
      secretInput.value = "";
    }

    status = "";
    try {
      await flow.activate({ password: secret });
    } catch {
      status = "İşlem tamamlanamadı. Tekrar deneyin.";
    }
    render();
  }

  root.addEventListener("click", onClick);

  return Object.freeze({
    start,
    render,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      root.removeEventListener("click", onClick);
    },
  });
}

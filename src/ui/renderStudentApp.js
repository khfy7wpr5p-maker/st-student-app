import { recoveryMarkup } from "./passwordRecovery.js";
import { ASSIGNMENT_STATES, PRACTICE_TYPES } from "../contracts/privateAssignment.js";
import { CONNECTIVITY_STATES } from "../offline/connectivityPort.js";
import { STUDENT_APP_SCREENS } from "./studentAppController.js";
import { escapeHtml } from "./escapeHtml.js";
import { renderChordBoardWorkspace } from "./renderChordBoardWorkspace.js";
import { renderPracticeWorkspace } from "./renderPracticeWorkspace.js";
import { renderPieceWorkspace } from "./renderPieceWorkspace.js";
import { renderStudentHome } from "./renderStudentHome.js";

export { escapeHtml } from "./escapeHtml.js";

function connectivityText(connectivityState) {
  if (connectivityState === CONNECTIVITY_STATES.ONLINE) {
    return "Çevrimiçi";
  }

  if (connectivityState === CONNECTIVITY_STATES.OFFLINE) {
    return "Çevrimdışı";
  }

  return "";
}

export function statusText(status, connectivityState) {
  return [
    connectivityText(connectivityState),
    status ?? "",
  ].filter((part) => part.length > 0).join(" · ");
}

function renderStatus(status, connectivityState) {
  const text = statusText(status, connectivityState);
  return `<div class="app-status" role="status" aria-live="polite">${escapeHtml(text)}</div>`;
}

function renderSignIn({ signInAvailable, recoveryAvailable }) {
  const disabled = signInAvailable ? "" : " disabled";

  return `
    <section aria-labelledby="page-title">
      <h1 id="page-title">ST Student</h1>
      <p>Çalışmalarına erişmek için giriş yap.</p>
      <label>
        E-posta
        <input
          type="email"
          data-sign-in-email
          autocomplete="email"
          inputmode="email"
          autocapitalize="none"
          spellcheck="false"
        >
      </label>
      <label>
        Şifre
        <input
          type="password"
          data-sign-in-password
          autocomplete="current-password"
        >
      </label>
      <button type="button" data-action="request-sign-in"${disabled}>Giriş Yap</button>
      ${recoveryAvailable ? recoveryMarkup() : ""}
      <details class="student-access-help">
        <summary>Davet bağlantım çalışmıyor</summary>
        <p>Hesabını daha önce açtıysan aynı e-posta ve şifreyle giriş yap. Uygulamayı telefonundan kaldırdıysan yeni davet gerekmez.</p>
        <p>İlk kez katılıyorsan öğretmeninden güncel davet bağlantısını iste.</p>
      </details>
      <details class="student-access-help">
        <summary>Ana ekrana nasıl eklerim?</summary>
        <p>iPhone’da Safari ile açıp Paylaş ve Ana Ekrana Ekle seçeneklerini kullan. Android’de Chrome menüsünden Ana ekrana ekle veya Uygulamayı yükle seçeneğini ara.</p>
      </details>
    </section>
  `;
}

function renderHome() {
  return `
    <section aria-labelledby="page-title">
      <h1 id="page-title">Ana Sayfa</h1>
      <nav aria-label="Ana menü">
        <button type="button" data-action="show-public-pool">Havuz</button>
        <button type="button" data-action="show-my-work">Benim Çalışmalarım</button>
        <button type="button" data-action="sign-out">Çıkış</button>
      </nav>
    </section>
  `;
}

function formatPublishedDate(value) {
  if (typeof value !== "string") {
    return "";
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());

  if (match === null) {
    return value.trim();
  }

  return `${match[3]}.${match[2]}.${match[1]}`;
}

function renderPublishedTime(value, className) {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "";
  }

  const stableValue = value.trim();

  return `<time class="${className}" datetime="${escapeHtml(stableValue)}">${escapeHtml(
    formatPublishedDate(stableValue),
  )}</time>`;
}

function renderWorkList({ heading, items, emptyText }) {
  const content =
    items.length === 0
      ? `<p>${escapeHtml(emptyText)}</p>`
      : `
        <ul class="work-list">
          ${items
            .map(
              (item) => `
                <li>
                  <span>${escapeHtml(item.title)}</span>
                  ${
                    item.deviceAvailable === true
                      ? '<span class="offline-availability">Cihazda mevcut</span>'
                      : ""
                  }
                  <button
                    type="button"
                    data-action="open-practice"
                    data-publication-id="${escapeHtml(item.publicationId)}"
                  >Çalışmayı Aç</button>
                </li>
              `,
            )
            .join("")}
        </ul>
      `;

  return `
    <section aria-labelledby="page-title">
      <h1 id="page-title">${escapeHtml(heading)}</h1>
      <button type="button" data-action="go-home">Ana Sayfa</button>
      ${content}
    </section>
  `;
}

function renderPool(state) {
  const list =
    state.items.length === 0
      ? `<div class="pool-empty">
          <img src="./src/assets/pool-fusion-music.svg" alt="" width="260" height="190">
          <p>Havuzda henüz içerik yok.</p>
        </div>`
      : `
        <ul class="pool-list">
          ${state.items
            .map(
              (item) => `
                <li>
                  <button
                    type="button"
                    class="pool-card"
                    data-action="open-pool-item"
                    data-pool-item-id="${escapeHtml(item.poolItemId)}"
                  >
                    <strong class="pool-card-title">${escapeHtml(item.title)}</strong>
                    ${
                      item.shortDescription
                        ? `<span class="pool-card-description">${escapeHtml(
                            item.shortDescription,
                          )}</span>`
                        : ""
                    }
                    ${renderPublishedTime(
                      item.publishedAt,
                      "pool-published-at",
                    )}
                  </button>
                </li>
              `,
            )
            .join("")}
        </ul>
      `;

  const detail =
    state.poolDetail === undefined
      ? ""
      : `
        <article class="pool-detail" aria-labelledby="pool-detail-title">
          <h2 id="pool-detail-title">${escapeHtml(state.poolDetail.title)}</h2>
          ${renderPublishedTime(
            state.poolDetail.publishedAt,
            "pool-detail-published-at",
          )}
          ${
            state.poolDetail.detailText
              ? `<p>${escapeHtml(state.poolDetail.detailText)}</p>`
              : ""
          }
        </article>
      `;

  return `
    <section class="pool-content" aria-labelledby="page-title">
      <h1 id="page-title">Havuz<span aria-hidden="true">.</span></h1>
      ${list}
      ${detail}
    </section>
  `;
}

function folderButton(state, value, label) {
  const active = state.assignmentState === value;

  return `
    <button
      type="button"
      data-action="show-work-folder"
      data-assignment-state="${value}"
      aria-pressed="${active ? "true" : "false"}"
    >${label}</button>
  `;
}

function duplicateWorkAccessibleLabels(items) {
  const counts = new Map();

  for (const item of items) {
    const title = typeof item.title === "string" ? item.title : "";
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }

  const seen = new Map();
  const labels = new Map();

  for (const item of items) {
    const title = typeof item.title === "string" ? item.title : "";
    const count = counts.get(title) ?? 0;

    if (count <= 1) {
      continue;
    }

    const ordinal = (seen.get(title) ?? 0) + 1;
    seen.set(title, ordinal);
    labels.set(item, `${title}, aynı adlı çalışma ${ordinal}/${count}`);
  }

  return labels;
}

function accessibleLabelAttribute(value) {
  return typeof value === "string" && value.length > 0
    ? ` aria-label="${escapeHtml(value)}"`
    : "";
}

function autofocusAttribute(active) {
  return active === true ? " autofocus" : "";
}

function renderPieceItem(
  item,
  accessibleLabel = "",
  returnPieceAssignmentId = null,
) {
  return `
    <li>
      <button
        type="button"
        class="work-title-link"
        data-action="open-piece"
        data-piece-assignment-id="${escapeHtml(
          item.pieceAssignmentId,
        )}"
        data-assignment-id="${escapeHtml(
          item.pieceAssignmentId,
        )}"
        data-assignment-state="${escapeHtml(
          item.state,
        )}"${accessibleLabelAttribute(accessibleLabel)}${autofocusAttribute(
          returnPieceAssignmentId === item.pieceAssignmentId,
        )}
      >
        ${escapeHtml(
          item.title,
        )}
      </button>
    </li>
  `;
}

function renderScoreAssignmentItem(item, accessibleLabel = "") {
  return `
    <li>
      <button
        type="button"
        class="work-title-link"
        data-action="open-assignment"
        data-assignment-id="${escapeHtml(item.assignmentId)}"${accessibleLabelAttribute(accessibleLabel)}
      >${escapeHtml(item.title)}</button>
    </li>
  `;
}

function renderChordAssignmentGroup(items) {
  if (items.length === 0) {
    return "";
  }

  return `
    <li class="assignment-group-item">
      <details class="chord-assignment-group">
        <summary>
          <span>Akor çalışması</span>
          <span class="chord-assignment-count">${items.length} akor</span>
        </summary>
        <div class="chord-assignment-options">
          ${items
            .map(
              (item) => `
                <button
                  type="button"
                  class="chord-assignment-option"
                  data-action="open-assignment"
                  data-assignment-id="${escapeHtml(item.assignmentId)}"
                >
                  <strong>${escapeHtml(item.title)}</strong>
                  ${
                    item.teacherNote
                      ? `<span>${escapeHtml(item.teacherNote)}</span>`
                      : ""
                  }
                </button>
              `,
            )
            .join("")}
        </div>
      </details>
    </li>
  `;
}

function renderMyWork(state) {
  const pieceItems = state.items.filter(
    (item) =>
      item.itemKind === "PIECE" ||
      typeof item.pieceAssignmentId ===
        "string",
  );
  const legacyItems = state.items.filter(
    (item) =>
      item.itemKind !== "PIECE" &&
      typeof item.pieceAssignmentId !==
        "string",
  );
  const scoreItems = legacyItems.filter(
    (item) =>
      item.practiceType ===
      PRACTICE_TYPES.SCORE,
  );
  const chordItems = legacyItems.filter(
    (item) =>
      item.practiceType ===
      PRACTICE_TYPES.CHORD_BOARD,
  );
  const accessibleLabels = duplicateWorkAccessibleLabels([
    ...pieceItems,
    ...scoreItems,
  ]);
  const returnPieceAssignmentId =
    typeof state.returnContext?.pieceAssignmentId === "string"
      ? state.returnContext.pieceAssignmentId
      : null;

  const content =
    state.items.length === 0
      ? "<p>Bu klasörde henüz çalışma yok.</p>"
      : `
        <ul class="assignment-list">
          ${pieceItems
            .map((item) =>
              renderPieceItem(
                item,
                accessibleLabels.get(item),
                returnPieceAssignmentId,
              ),
            )
            .join("")}
          ${scoreItems
            .map((item) =>
              renderScoreAssignmentItem(item, accessibleLabels.get(item)),
            )
            .join("")}
          ${renderChordAssignmentGroup(
            chordItems,
          )}
        </ul>
      `;

  return `
    <section aria-labelledby="page-title">
      <p class="work-eyebrow">SENİN MÜZİK ALANIN</p>
      <h1 id="page-title" aria-label="Benim Çalışmalarım">Çalışmalarım<span aria-hidden="true">.</span></h1>
      <div class="work-invitation">
        <div><p class="work-invitation-title">Sıradaki parçan?</p><p>Çalmak istediğin eseri öğretmeninle paylaş.</p>
          <button type="button" data-action="show-work-request" aria-label="Eser İste">Eser İste</button>
        </div>
        <img src="./src/assets/work-fusion-music.svg" alt="" width="180" height="150">
      </div>
      <nav class="work-folders" aria-label="Çalışma klasörleri">
        ${folderButton(
          state,
          ASSIGNMENT_STATES.ACTIVE,
          "Aktif Çalışmalar",
        )}
        ${folderButton(
          state,
          ASSIGNMENT_STATES.COMPLETED,
          "Bitmiş Çalışmalar",
        )}
        ${folderButton(
          state,
          ASSIGNMENT_STATES.REPERTOIRE,
          "Repertuarım",
        )}
      </nav>
      ${content}
    </section>
  `;
}

function renderWorkRequest(state) {
  const submitting = state.workRequestSubmitting === true;
  const poolStatus = state.workRequestPoolStatus ?? "idle";
  const rows = state.workRequestItems ?? [];
  const feedback = state.workRequestStatus === "success"
    ? '<p class="work-request-status" role="status" aria-live="polite">İsteğiniz öğretmeninize gönderildi.</p>'
    : state.workRequestStatus === "error"
      ? '<p class="work-request-error" role="alert">Gönderim doğrulanamadı. İnternet bağlantınızı ve bekleyen istekleri kontrol edin.</p>'
      : "";
  const poolFeedback = poolStatus === "loading"
    ? '<p role="status">İstekler yükleniyor…</p>'
    : poolStatus === "error"
      ? '<p role="status">İstek listesi güncellenemedi. Liste için internet bağlantısı gerekir.</p><button type="button" data-action="refresh-work-request-pool">Listeyi yenile</button>'
      : "";
  return `
    <section aria-labelledby="page-title">
      <p class="work-eyebrow">AKLINDA BİR ŞARKI MI VAR?</p>
      <h1 id="page-title">Eser İste<span aria-hidden="true">.</span></h1>
      <p class="work-request-description">Çalmak istediğin eserin adını yaz. İsteğini öğretmenin değerlendirsin.</p>
      <form data-work-request-form>
        <label for="work-request-title">Eser adı</label>
        <input id="work-request-title" type="text" data-work-request-title
          autocomplete="off" maxlength="200" required
          placeholder="Örn. Fikrimin İnce Gülü"
          value="${escapeHtml(state.workRequestDraft ?? "")}"${submitting ? " readonly" : ""}>
        <button type="submit" data-action="submit-work-request"${submitting ? " disabled" : ""} aria-label="${submitting ? "Gönderiliyor…" : "Gönder"}">${submitting ? "Gönderiliyor…" : "Gönder"}</button>
        ${feedback}
      </form>
      <section class="work-request-pending" aria-labelledby="pending-request-title" aria-busy="${poolStatus === "loading"}">
        <h2 id="pending-request-title">Bekleyen Eser İstekleri</h2>
        <p>Öğretmeninin öğrencilerinden gelen eser istekleri.</p>
        ${poolFeedback}
        ${rows.length > 0 ? `<ul class="shared-request-list">${rows.map((item) => `<li><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.displayNameOrNickname)}</span></li>`).join("")}</ul>` : poolStatus === "ready" ? "<p>Bekleyen eser isteği yok.</p>" : ""}
      </section>
    </section>
  `;
}

function renderSharedRequestPool(state) {
  const content =
    state.items.length === 0
      ? "<p>Havuzda bekleyen istek yok.</p>"
      : `
        <ul class="shared-request-list">
          ${state.items
            .map(
              (item) => `
                <li>
                  <strong>${escapeHtml(item.title)}</strong>
                  <span>${escapeHtml(item.displayNameOrNickname)}</span>
                </li>
              `,
            )
            .join("")}
        </ul>
      `;

  return `
    <section aria-labelledby="page-title">
      <h1 id="page-title">Havuz</h1>
      <p>Öğretmeninizin öğrencilerinden bekleyen eser istekleri.</p>
      ${content}
    </section>
  `;
}

function renderPractice(practice, { showHomeAction = true } = {}) {
  const saveStatus =
    practice?.offlineSaveFailed === true
      ? '<p class="offline-save-status" role="status">Çevrimdışı kaydedilemedi.</p>'
      : "";

  return `${saveStatus}${renderPracticeWorkspace(practice, {
    showHomeAction,
  })}`;
}

function currentPageAttribute(active) {
  return active ? ' aria-current="page"' : "";
}

function renderWorkShell(body, state, statusMarkup) {
  const request = state.screen === STUDENT_APP_SCREENS.WORK_REQUEST;
  const pool = state.screen === STUDENT_APP_SCREENS.PUBLIC_POOL;
  return `<div class="student-work-shell">
    <header class="work-header">
      <button type="button" class="work-back" data-action="${request ? "back-from-work-request" : "go-home"}">← ${request ? "Çalışmalarım" : "Ana ekran"}</button>
      ${statusMarkup}
      <details class="work-menu"><summary aria-label="Öğrenci menüsü">⋯</summary>
        <nav aria-label="Öğrenci menüsü">
          ${pool
            ? '<button type="button" data-action="show-my-work" aria-label="Benim Çalışmalarım">Çalışmalarım</button>'
            : '<button type="button" data-action="show-public-pool">Havuz</button>'}
          <button type="button" data-action="sign-out">Çıkış</button>
        </nav>
      </details>
    </header>
    <div class="work-content">${body}</div>
    <footer class="work-footer"><span>ST <small>student</small></span><span aria-hidden="true">♩ ─ ♫</span></footer>
  </div>`;
}

function renderStudent08Shell(body, state, statusMarkup = "") {
  const poolCurrent =
    state.screen === STUDENT_APP_SCREENS.PUBLIC_POOL;
  const practiceCurrent =
    state.screen === STUDENT_APP_SCREENS.PRACTICE;
  const chordBoardCurrent =
    state.screen ===
    STUDENT_APP_SCREENS.CHORD_BOARD;
  const myWorkCurrent =
    state.screen === STUDENT_APP_SCREENS.MY_WORK ||
    state.screen === STUDENT_APP_SCREENS.WORK_REQUEST ||
    state.screen === STUDENT_APP_SCREENS.SHARED_REQUEST_POOL ||
    practiceCurrent ||
    chordBoardCurrent;
  const shellClass = practiceCurrent
    ? "student-shell student-shell-practice"
    : "student-shell";
  const navigationStatus = practiceCurrent ? "" : statusMarkup;
  const contentStatus = practiceCurrent ? statusMarkup : "";

  return `
    <div class="${shellClass}">
      <aside class="student-navigation">
        ${navigationStatus}
        <nav aria-label="Öğrenci menüsü">
          <button
            type="button"
            aria-label="Havuz"
            ${currentPageAttribute(poolCurrent)}
            data-action="show-public-pool"
          ><span class="nav-label-full">Havuz</span><span class="nav-label-short" aria-hidden="true">Havuz</span></button>
          <button
            type="button"
            aria-label="Benim Çalışmalarım"
            ${currentPageAttribute(myWorkCurrent)}
            data-action="show-my-work"
          ><span class="nav-label-full">Benim Çalışmalarım</span><span class="nav-label-short" aria-hidden="true">Çalışmalar</span></button>
          <button
            type="button"
            aria-label="Çıkış"
            data-action="sign-out"
          ><span class="nav-label-full">Çıkış</span><span class="nav-label-short" aria-hidden="true">Çıkış</span></button>
        </nav>
      </aside>
      <div class="student-content">
        ${contentStatus}
        ${body}
      </div>
    </div>
  `;
}

export function renderStudentApp(
  state,
  {
    signInAvailable = true,
    recoveryAvailable = false,
    status = "",
    connectivityState = null,
  } = {},
) {
  let body;
  let statusRenderedInsideShell = false;

  if (state.student08 === true && state.screen === STUDENT_APP_SCREENS.HOME) {
    return `<main class="student-app student-app-home">${renderStudentHome(
      renderStatus(status, connectivityState),
    )}</main>`;
  }

  if (state.student08 === true) {
    switch (state.screen) {
      case STUDENT_APP_SCREENS.PUBLIC_POOL:
        body = renderPool(state);
        break;
      case STUDENT_APP_SCREENS.MY_WORK:
        body = renderMyWork(state);
        break;
      case STUDENT_APP_SCREENS.WORK_REQUEST:
        body = renderWorkRequest(state);
        break;
      case STUDENT_APP_SCREENS.SHARED_REQUEST_POOL:
        body = renderSharedRequestPool(state);
        break;
      case STUDENT_APP_SCREENS.PRACTICE:
        body = renderPractice(state.practice, { showHomeAction: false });
        break;
      case STUDENT_APP_SCREENS.PIECE_WORKSPACE:
        body = renderPieceWorkspace(
          state.pieceWorkspace,
        );
        break;
      case STUDENT_APP_SCREENS.CHORD_BOARD:
        body = renderChordBoardWorkspace(
          state.chordBoard,
        );
        break;
      case STUDENT_APP_SCREENS.SIGN_IN:
        body = renderSignIn({ signInAvailable, recoveryAvailable });
        break;
      default:
        throw new Error("unknown student app screen");
    }

    if (state.screen === STUDENT_APP_SCREENS.MY_WORK || state.screen === STUDENT_APP_SCREENS.WORK_REQUEST || state.screen === STUDENT_APP_SCREENS.PUBLIC_POOL) {
      body = renderWorkShell(body, state, renderStatus(status, connectivityState));
      statusRenderedInsideShell = true;
    } else if (
      state.screen !==
        STUDENT_APP_SCREENS.SIGN_IN &&
      state.screen !==
        STUDENT_APP_SCREENS.PIECE_WORKSPACE
    ) {
      body = renderStudent08Shell(
        body,
        state,
        renderStatus(status, connectivityState),
      );
      statusRenderedInsideShell = true;
    }
  } else {
    switch (state.screen) {
      case STUDENT_APP_SCREENS.SIGN_IN:
        body = renderSignIn({ signInAvailable, recoveryAvailable });
        break;
      case STUDENT_APP_SCREENS.HOME:
        body = renderHome();
        break;
      case STUDENT_APP_SCREENS.PUBLIC_POOL:
        body = renderWorkList({
          heading: "Havuz",
          items: state.items,
          emptyText: "Havuzda henüz çalışma yok.",
        });
        break;
      case STUDENT_APP_SCREENS.MY_WORK:
        body = renderWorkList({
          heading: "Benim Çalışmalarım",
          items: state.items,
          emptyText: "Henüz atanmış çalışma yok.",
        });
        break;
      case STUDENT_APP_SCREENS.PRACTICE:
        body = renderPractice(state.practice);
        break;
      default:
        throw new Error("unknown student app screen");
    }
  }

  return `<main class="student-app">${statusRenderedInsideShell
    ? ""
    : renderStatus(status, connectivityState)}${body}</main>`;
}

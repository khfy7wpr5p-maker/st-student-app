import { PRACTICE_CAPABILITY_STATES } from "../practice/practiceCapabilities.js";
import { escapeHtml } from "./escapeHtml.js";

function capabilityOf(practice, name) {
  const value = practice?.capabilities?.[name];

  return Object.values(PRACTICE_CAPABILITY_STATES).includes(value)
    ? value
    : PRACTICE_CAPABILITY_STATES.UNAVAILABLE;
}

function renderNotation(
  practice,
  notationHeading,
  showNotationSizing,
) {
  const capability = capabilityOf(practice, "notation");
  const heading = escapeHtml(notationHeading);

  if (capability === PRACTICE_CAPABILITY_STATES.AVAILABLE) {
    return `
      <section class="practice-notation practice-primary" aria-labelledby="notation-heading">
        <h2 id="notation-heading">${heading}</h2>
        ${showNotationSizing ? `
          <div class="piece-notation-sizing" role="group" aria-label="Nota boyutu">
            <button type="button" data-action="decrease-piece-notation" aria-label="Notayı küçült">−</button>
            <output data-piece-notation-size aria-label="Nota boyutu yüzdesi">100%</output>
            <button type="button" data-action="increase-piece-notation" aria-label="Notayı büyüt">+</button>
            <button type="button" data-action="fit-piece-notation">Genişliğe sığdır</button>
          </div>` : ""}
        <div id="st-score-root" role="region" aria-label="${heading}"></div>
      </section>
    `;
  }

  if (capability === PRACTICE_CAPABILITY_STATES.ERROR) {
    return `
      <section class="practice-notation practice-primary" aria-labelledby="notation-heading">
        <h2 id="notation-heading">${heading}</h2>
        <p role="status">${heading} görüntülenemedi.</p>
      </section>
    `;
  }

  return `
    <section class="practice-notation practice-primary" aria-labelledby="notation-heading">
      <h2 id="notation-heading">${heading}</h2>
      <p>${heading} görünümü bu çalışma için kullanılamıyor.</p>
    </section>
  `;
}

function renderViolin(practice, notationHeading, compact = false) {
  if (
    notationHeading !== "Nota" ||
    capabilityOf(practice, "violin") !==
    PRACTICE_CAPABILITY_STATES.AVAILABLE
  ) {
    return "";
  }

  return `
    <section class="practice-violin practice-secondary${compact ? ' practice-violin-compact' : ''}" aria-labelledby="violin-heading">
      <h2 id="violin-heading"${compact ? ' class="violin-heading"' : ''}>Keman</h2>
      ${compact ? '<button type="button" class="violin-detail-toggle" data-action="toggle-violin-detail" aria-expanded="false" aria-controls="violin-detail" aria-label="Keman klavyesini genişlet">↗</button>' : ''}
      <div
        class="violin-fingerboard-host"
        data-violin-fingerboard
        role="region"
        aria-label="Birinci pozisyon keman klavyesi"
      >
        <div class="violin-fingerboard-empty">
          <p class="violin-fingering-text">Çalma başladığında tel ve parmak konumu burada gösterilir.</p>
        </div>
      </div>
      ${compact ? `<div id="violin-detail" data-violin-detail hidden role="region" aria-label="Keman klavyesi ayrıntısı">
        <button type="button" data-action="close-violin-detail" aria-label="Keman ayrıntısını kapat">Kapat</button>
        <div data-violin-detail-state></div>
      </div>` : ''}
    </section>
  `;
}

function tempoValue(practice) {
  const value = practice?.practice?.tempoBpm;
  return Number.isFinite(value) && value > 0 ? String(value) : "";
}

function renderPlayback(practice) {
  const playback = capabilityOf(practice, "playback");

  if (playback === PRACTICE_CAPABILITY_STATES.ERROR) {
    return `
      <section class="practice-playback practice-secondary" aria-labelledby="playback-heading">
        <h2 id="playback-heading">Dinleme</h2>
        <p role="status">Dinleme kullanılamadı.</p>
      </section>
    `;
  }

  if (playback !== PRACTICE_CAPABILITY_STATES.AVAILABLE) {
    return `
      <section class="practice-playback practice-secondary" aria-labelledby="playback-heading">
        <h2 id="playback-heading">Dinleme</h2>
        <p>Dinleme bu çalışma için kullanılamıyor.</p>
      </section>
    `;
  }

  const metronome = `
    <label class="practice-metronome">
      <span>Metronom</span>
      <select aria-label="Metronom" data-metronome>
        <option value="off">Kapalı</option>
        <option value="main">Ana vuruş</option>
        <option value="eighth">Sekizlik</option>
      </select>
    </label>`;
  const tempo =
    capabilityOf(practice, "tempoChange") ===
    PRACTICE_CAPABILITY_STATES.AVAILABLE
      ? `
        <div class="practice-tempo">
          <label for="practice-tempo">Tempo</label>
          <input
            id="practice-tempo"
            data-practice-tempo
            aria-describedby="tempo-description"
            type="number"
            min="20"
            max="300"
            step="1"
            inputmode="numeric"
            value="${escapeHtml(tempoValue(practice))}"
          >
          <span class="practice-tempo-unit" aria-hidden="true">BPM</span>
          <span class="sr-only" id="tempo-description">Dakikadaki dörtlük sayısı</span>
          <button
            type="button"
            class="practice-tempo-apply"
            data-action="set-practice-tempo"
            aria-label="Tempoyu uygula"
            title="Tempoyu uygula"
          ><span aria-hidden="true">✓</span></button>
          ${metronome}
        </div>
      `
      : metronome;

  const repeatChecked =
    practice?.practice?.measureRepeatEnabled === true ? " checked" : "";

  const repeat =
    capabilityOf(practice, "measureRepeat") ===
    PRACTICE_CAPABILITY_STATES.AVAILABLE
      ? `
        <label class="practice-repeat">
          <input type="checkbox" data-action="set-measure-repeat"${repeatChecked}>
          Ölçü tekrarını aç
        </label>
      `
      : "";

  const quality =
    practice?.playbackQuality === "APPROXIMATE"
      ? '<p class="practice-playback-quality">Yaklaşık çalma</p>'
      : "";

  return `
    <section class="practice-playback practice-secondary" aria-labelledby="playback-heading">
      <h2 id="playback-heading" class="sr-only">Dinleme</h2>
      <div class="practice-playback-toolbar">
        ${quality}
        <div class="practice-playback-controls" role="group" aria-label="Dinleme kontrolleri">
          <button
            type="button"
            class="practice-control-button"
            data-action="play-practice"
            aria-label="Dinle"
            title="Dinle"
          ><span aria-hidden="true">▶</span></button>
          <button
            type="button"
            class="practice-control-button"
            data-action="pause-practice"
            aria-label="Duraklat"
            title="Duraklat"
          ><span aria-hidden="true">⏸</span></button>
          <button
            type="button"
            class="practice-control-button"
            data-action="restart-practice"
            aria-label="Baştan"
            title="Baştan"
          ><span aria-hidden="true">↺</span></button>
        </div>
        ${tempo}
      </div>
      <small data-meter-message role="status" hidden></small>
      <div class="practice-options">
        ${repeat}
        <div class="count-in">
          <span class="count-status" data-count-status role="status"></span>
          <select aria-label="Hazırlık sayımı" data-count-bars>
            <option value="off">Kapalı</option>
            <option value="1">1 ölçü</option>
            <option value="2" selected>2 ölçü</option>
            <option value="4">4 ölçü</option>
          </select>
          <strong data-count-number hidden aria-hidden="true"></strong>
        </div>
      </div>
    </section>
  `;
}

export function renderPracticeWorkspace(
  practice,
  {
    showHomeAction = true,
    showTitle = true,
    notationHeading = "Nota",
    showNotationSizing = false,
    compactViolin = false,
  } = {},
) {
  if (practice === null || typeof practice !== "object") {
    throw new TypeError("practice state is required");
  }

  const homeAction = showHomeAction
    ? '<button type="button" data-action="go-home">Ana Sayfa</button>'
    : "";
  const title = showTitle
    ? `<h1 id="page-title">${escapeHtml(
        practice.title ?? "Çalışma",
      )}</h1>`
    : "";
  const teacherNote =
    showTitle &&
    typeof practice.teacherNote === "string" &&
    practice.teacherNote.length > 0
      ? `<p class="teacher-note"><span class="teacher-note-label">Öğretmen notu</span>${escapeHtml(practice.teacherNote)}</p>`
      : "";
  const sectionLabel = showTitle
    ? 'aria-labelledby="page-title"'
    : 'aria-label="Nota çalışması"';
  const violin = renderViolin(practice, notationHeading, compactViolin);
  const dock = compactViolin && violin.length > 0;

  return `
    <section class="practice-workspace" ${sectionLabel}>
      ${title}
      ${teacherNote}
      ${homeAction}
      ${renderNotation(
        practice,
        notationHeading,
        showNotationSizing,
      )}
      ${dock ? '<section class="practice-dock" data-violin-dock aria-label="Keman ve dinleme">' : ''}
        ${violin}
        ${renderPlayback(practice)}
      ${dock ? '</section>' : ''}
    </section>
  `;
}

import { countInPlan } from "../playback/countInPlan.js";

const preferenceKey = "st.practice.count-in.v1";
const metronomeKey = "st.practice.metronome.v1";
const modes = ["off", "main", "eighth"];
const choices = ["0", "1", "2", "4"];

export function createCountInPresentation(root) {
  let bars = 2;
  let mode = "off";
  let meter = null;
  try {
    const raw = globalThis.localStorage.getItem(preferenceKey);
    if (choices.includes(raw)) bars = Number(raw);
    const savedMode = globalThis.localStorage.getItem(metronomeKey);
    if (modes.includes(savedMode)) mode = savedMode;
  } catch { /* Private browsing may disable storage. */ }

  let frame = null;
  let preview = "";
  function refreshMetronome() {
    const choice = root.querySelector("[data-metronome]");
    if (!choice) return;
    choice.value = mode;
    const message = root.querySelector("[data-meter-message]");
    if (!message) return;
    message.hidden = mode === "off" || meter !== false;
    message.textContent = message.hidden ? "" : "Bu bölümde metronom kullanılamıyor.";
  }

  function refresh() {
    const select = root.querySelector("[data-count-bars]");
    if (!select) return;
    select.value = bars ? String(bars) : "off";
    const number = root.querySelector("[data-count-number]");
    const message = root.querySelector("[data-count-status]");
    const pause = root.querySelector('[data-action="pause-practice"]');
    const label = frame ? "Hazırlığı iptal et" : "Duraklat";
    if (pause && pause.getAttribute("aria-label") !== label) {
      pause.setAttribute("aria-label", label);
      pause.title = label;
    }
    const status = frame ? (frame.neutral ? "Hazırlan" : "Hazırlan · " + frame.bar + "/" + frame.bars) : preview;
    if (message.textContent !== status) message.textContent = status;
    number.textContent = frame ? String(frame.beat) : "";
    select.hidden = !!frame;
    select.title = "Hazırlık sayımı";
    number.hidden = !frame;
  }

  function synchronize(controller, playbackPort) {
    if (!root.querySelector("[data-count-bars]")) return;
    playbackPort?.setMetronome?.(mode);
    refreshMetronome();
    preview = "";
    try {
      const pkg = controller.getScoreFollowSource()?.pkg;
      const plan = pkg && playbackPort.getScoreFollowPlaybackContextForPackage(pkg)?.plan;
      if (plan && bars) {
        const index = playbackPort.getCountInStartIndex(pkg);
        const measure = plan.measures[index];
        const beat = measure?.startBeat ?? 0;
        const tempo = plan.tempoMap.filter(t => t.beat <= beat).at(-1)?.bpm ?? plan.referenceTempoBpm;
        const bpm = playbackPort.getCountInTempo(pkg) * tempo / plan.referenceTempoBpm;
        const lead = countInPlan(plan, index, bars, bpm);
        preview = (lead.neutral ? "Süre" : lead.meter) + " · " +
          Number(lead.seconds.toFixed(2)).toLocaleString("tr-TR") + " sn";
      }
    } catch { /* Preview must not block practicing. */ }
    refresh();
  }

  return {
    countInBars: () => bars,
    onMeter(value) {
      meter = value;
      refreshMetronome();
    },
    selectMetronome(value, playbackPort) {
      if (!modes.includes(value)) return;
      mode = value;
      try { globalThis.localStorage.setItem(metronomeKey, mode); } catch { /* Session only. */ }
      playbackPort?.setMetronome?.(mode);
      refreshMetronome();
    },
    onCountIn(value) {
      frame = value;
      refresh();
    },
    select(raw) {
      if (raw === "off") raw = "0";
      if (!choices.includes(raw)) return;
      bars = Number(raw);
      try { globalThis.localStorage.setItem(preferenceKey, raw); } catch { /* Session only. */ }
    },
    synchronize,
  };
}

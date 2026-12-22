import { createMetronome } from "./metronome.js";
import { countInPlan } from "./countInPlan.js";
import { scheduleCountIn } from "./countInAudio.js";

const LOOKAHEAD_MS = 50;
const SCHEDULE_AHEAD_SECONDS = 0.25;
export const MIN_TEMPO_BPM = 20;
export const MAX_TEMPO_BPM = 300;
const SCORE_AUDIO_MIN_LEAD_SECONDS = 0.02;

function validTempo(value) {
  return (
    Number.isFinite(value) &&
    value >= MIN_TEMPO_BPM &&
    value <= MAX_TEMPO_BPM
  );
}

function sortedTempoMap(plan) {
  return Array.isArray(plan?.tempoMap) ? plan.tempoMap : [];
}

function scoreEndBeat(plan) {
  const lastMeasure = plan?.measures?.at?.(-1);
  if (Number.isFinite(lastMeasure?.endBeat)) {
    return lastMeasure.endBeat;
  }

  let end = 0;
  for (const note of plan?.notes ?? []) {
    end = Math.max(end, note.startBeat + note.durationBeats);
  }
  return end;
}

function tempoAtBeat(plan, beat) {
  const map = sortedTempoMap(plan);
  let bpm = plan.referenceTempoBpm;

  for (const entry of map) {
    if (entry.beat > beat) {
      break;
    }
    bpm = entry.bpm;
  }

  return bpm;
}

function beatToSeconds(plan, beat, selectedTempoBpm) {
  const target = Math.max(0, beat);
  const map = sortedTempoMap(plan);
  const scale = plan.referenceTempoBpm / selectedTempoBpm;
  let cursorBeat = 0;
  let bpm = tempoAtBeat(plan, 0);
  let seconds = 0;

  for (const entry of map) {
    if (entry.beat <= 0) {
      bpm = entry.bpm;
      continue;
    }

    if (entry.beat >= target) {
      break;
    }

    seconds +=
      (entry.beat - cursorBeat) *
      (60 / bpm) *
      scale;
    cursorBeat = entry.beat;
    bpm = entry.bpm;
  }

  seconds +=
    (target - cursorBeat) *
    (60 / bpm) *
    scale;

  return seconds;
}

function secondsToBeat(plan, seconds, selectedTempoBpm) {
  if (seconds <= 0) {
    return 0;
  }

  const map = sortedTempoMap(plan);
  const scale = plan.referenceTempoBpm / selectedTempoBpm;
  const endBeat = scoreEndBeat(plan);
  let cursorBeat = 0;
  let cursorSeconds = 0;
  let bpm = tempoAtBeat(plan, 0);

  for (const entry of map) {
    if (entry.beat <= 0) {
      bpm = entry.bpm;
      continue;
    }

    const segmentSeconds =
      (entry.beat - cursorBeat) *
      (60 / bpm) *
      scale;

    if (cursorSeconds + segmentSeconds >= seconds) {
      return Math.min(
        endBeat,
        cursorBeat +
          (seconds - cursorSeconds) /
            ((60 / bpm) * scale),
      );
    }

    cursorSeconds += segmentSeconds;
    cursorBeat = entry.beat;
    bpm = entry.bpm;
  }

  return Math.min(
    endBeat,
    cursorBeat +
      (seconds - cursorSeconds) /
        ((60 / bpm) * scale),
  );
}

function boundedError(message) {
  return new Error(message);
}

export function createWebAudioPianoEngine({
  audioContextFactory,
  audioContextSupported = null,
  sampleBank,
  scoreAudioVoice = null,
  clock = globalThis,
  countInBars = () => 0,
  onCountIn = () => {},
  onMeter = null,
} = {}) {
  const metronome = createMetronome(onMeter, () =>
    usesScoreAudioVoice(currentPlaybackInstrument) ? SCORE_AUDIO_MIN_LEAD_SECONDS : 0);
  let loopWindows = null;
  let context = null;
  let masterGain = null;
  let currentPlan = null;
  let selectedTempoBpm = null;
  let playing = false;
  let preparation = null;
  let needsCountIn = true;
  let pausedBeat = 0;
  let anchorBeat = 0;
  let anchorTime = 0;
  let schedulerId = null;
  let scheduled = new Set();
  let repeatMeasureIndex = null;
  let activeRange = null;
  let generation = 0;
  let preparationEpoch = 0;
  let schedulingEpoch = 0;
  let currentPlaybackInstrument = null;
  let currentPartInstruments = null;
  let currentSourceRevisionId = null;
  const activeSources = new Set();
  const positionListeners = new Set();

  function usesScoreAudioVoice(instrumentId) {
    return (
      instrumentId === "GRAND_PIANO" ||
      instrumentId === "VIOLIN" ||
      instrumentId === "CLASSICAL_GUITAR"
    );
  }

  function isSupported(instrumentId = null, partInstruments = null) {
    if (partInstruments !== null) {
      const values = Object.values(partInstruments);
      return values.length > 0 && values.every(id => isSupported(id));
    }
    const audioBoundaryAvailable =
      audioContextSupported === null
        ? typeof audioContextFactory === "function"
        : audioContextSupported === true;

    if (!audioBoundaryAvailable || typeof audioContextFactory !== "function") {
      return false;
    }
    return usesScoreAudioVoice(instrumentId)
      ? scoreAudioVoice?.isSupported?.(instrumentId) === true
      : sampleBank?.isConfigured?.() === true;
  }

  function ensureContext() {
    if (context !== null) {
      return context;
    }

    const candidate = audioContextFactory?.();

    if (
      candidate === null ||
      typeof candidate !== "object" ||
      typeof candidate.createBufferSource !== "function" ||
      typeof candidate.createGain !== "function"
    ) {
      throw boundedError("audio playback unavailable");
    }

    context = candidate;
    masterGain = context.createGain();
    masterGain.gain.value = 0.16;
    masterGain.connect(context.destination);
    return context;
  }

  function clearScheduler() {
    if (schedulerId !== null) {
      clock.clearInterval?.(schedulerId);
      schedulerId = null;
    }
  }

  function stopSources() {
    metronome.cancel(context?.currentTime ?? 0);
    loopWindows = null;
    preparation?.cancel();
    preparation = null;
    schedulingEpoch += 1;
    try {
      scoreAudioVoice?.stopAll?.();
    } catch {
      // Voice-lane teardown is best-effort at transport boundaries.
    }
    for (const source of activeSources) {
      try {
        source.stop(context?.currentTime ?? 0);
      } catch {
        // Already-stopped browser nodes are harmless during teardown.
      }
    }
    activeSources.clear();
    scheduled = new Set();
  }

  function currentBeatSnapshot() {
    if (currentPlan === null) {
      return 0;
    }

    if (!playing || context === null) {
      return pausedBeat;
    }

    if (loopWindows && context.currentTime >= anchorTime) {
      const { origin, period, startSeconds } = loopWindows;
      const elapsed = context.currentTime - origin;
      const phase = Math.max(0, elapsed - Math.floor((elapsed + 1e-9) / period) * period);
      return secondsToBeat(currentPlan, startSeconds + phase, selectedTempoBpm);
    }

    const anchorSeconds = beatToSeconds(
      currentPlan,
      anchorBeat,
      selectedTempoBpm,
    );
    const elapsed = Math.max(0, context.currentTime - anchorTime);

    const beat = secondsToBeat(
      currentPlan,
      anchorSeconds + elapsed,
      selectedTempoBpm,
    );

    return activeRange === null
      ? beat
      : Math.min(activeRange.endBeat, beat);
  }

  function positionSnapshot() {
    return Object.freeze({
      generation,
      beat: currentBeatSnapshot(),
      playing,
    });
  }

  function publishPosition() {
    const snapshot = positionSnapshot();
    for (const listener of [...positionListeners]) {
      try {
        listener(snapshot);
      } catch {
        // Position observers cannot break the audio scheduler.
      }
    }
  }

  function validRange(plan, startBeat, endBeat) {
    const scoreEnd = scoreEndBeat(plan);
    return (
      Number.isFinite(startBeat) &&
      Number.isFinite(endBeat) &&
      startBeat >= 0 &&
      endBeat > startBeat &&
      Number.isFinite(scoreEnd) &&
      endBeat <= scoreEnd + 1e-9
    );
  }

  function completeActiveRange() {
    if (activeRange === null) {
      return false;
    }

    const endBeat = activeRange.endBeat;
    pausedBeat = endBeat;
    playing = false;
    activeRange = null;
    clearScheduler();
    stopSources();
    publishPosition();
    return true;
  }

  function repeatMeasure() {
    if (
      currentPlan === null ||
      repeatMeasureIndex === null ||
      !Array.isArray(currentPlan.measures)
    ) {
      return null;
    }

    return currentPlan.measures.find(
      (measure) => measure.index === repeatMeasureIndex,
    ) ?? null;
  }

  function containingMeasureIndex(beat) {
    if (
      currentPlan === null ||
      !Array.isArray(currentPlan.measures) ||
      currentPlan.measures.length === 0
    ) {
      return null;
    }

    for (const measure of currentPlan.measures) {
      if (
        measure.startBeat <= beat &&
        beat < measure.endBeat
      ) {
        return measure.index;
      }
    }

    const last = currentPlan.measures.at(-1);

    if (
      last !== undefined &&
      Math.abs(beat - last.endBeat) <= 1e-9
    ) {
      return last.index;
    }

    return null;
  }

  function reanchor(beat) {
    anchorBeat = beat;
    pausedBeat = beat;
    anchorTime = context.currentTime + (metronome.enabled ? SCORE_AUDIO_MIN_LEAD_SECONDS : 0);
    scheduled = new Set();
  }

  function beatWhen(beat) {
    return (
      anchorTime +
      beatToSeconds(currentPlan, beat, selectedTempoBpm) -
      beatToSeconds(currentPlan, anchorBeat, selectedTempoBpm)
    );
  }

  function noteWhen(note) {
    return beatWhen(note.startBeat);
  }

  function durationBetweenBeats(startBeat, endBeat) {
    return Math.max(
      0,
      beatToSeconds(currentPlan, endBeat, selectedTempoBpm) -
        beatToSeconds(currentPlan, startBeat, selectedTempoBpm),
    );
  }

  function noteDurationSeconds(note) {
    return Math.max(
      0.02,
      durationBetweenBeats(
        note.startBeat,
        note.startBeat + note.durationBeats,
      ),
    );
  }

  function scheduleSource(note, index, now, startBeat, duration, target = beatWhen(startBeat), seen = scheduled, cycle = 0) {
    const instrumentId = instrumentFor(note, currentPlaybackInstrument, currentPartInstruments);
    const when = usesScoreAudioVoice(instrumentId)
      ? Math.max(now + SCORE_AUDIO_MIN_LEAD_SECONDS, target)
      : Math.max(now, target);
    const end = when + duration;
    if (usesScoreAudioVoice(instrumentId)) {
      scoreAudioVoice.scheduleNote({
        requestId:
          `${currentPlan.packageId}:${generation}:${schedulingEpoch}:${cycle}:${index}:${startBeat}`,
        sourceRevisionId:
          currentSourceRevisionId ?? currentPlan.packageId,
        instrumentId,
        midi: note.midi,
        ...(note.velocity === undefined ? {} : { velocity: note.velocity }),
        startTimeSeconds: when,
        durationSeconds: duration,
      });
      seen.add(index);
      return;
    }
    const resolved = sampleBank.resolveMidi(note.midi);
    const source = context.createBufferSource();
    const gain = context.createGain();

    source.buffer = resolved.buffer;
    source.playbackRate.value = resolved.playbackRate;
    source.connect(gain);
    gain.connect(masterGain);

    gain.gain.setValueAtTime(0, when);
    const attackEnd = Math.min(end, when + 0.005);
    const expressionGain = note.velocity === undefined ? 1 : note.velocity / 0.8;
    gain.gain.linearRampToValueAtTime(expressionGain, attackEnd);

    const releaseStart = Math.max(
      attackEnd,
      end - 0.012,
    );
    gain.gain.setValueAtTime(expressionGain, releaseStart);
    gain.gain.linearRampToValueAtTime(0, end);

    source.start(when);
    source.stop(end);
    source.onended = () => activeSources.delete(source);
    activeSources.add(source);
    seen.add(index);
  }

  function scheduleNote(note, index, now) {
    scheduleSource(
      note,
      index,
      now,
      note.startBeat,
      noteDurationSeconds(note),
    );
  }

  function scheduleRangeNote(note, index, now, beat) {
    const range = activeRange;
    if (range === null) return false;

    const noteEnd = note.startBeat + note.durationBeats;
    if (
      noteEnd <= range.startBeat ||
      note.startBeat >= range.endBeat
    ) {
      scheduled.add(index);
      return true;
    }

    const segmentStart = Math.max(note.startBeat, range.startBeat);
    const segmentEnd = Math.min(noteEnd, range.endBeat);

    if (segmentEnd <= segmentStart) {
      scheduled.add(index);
      return true;
    }

    if (
      segmentStart < beat - 1e-9 &&
      !(note.startBeat < range.startBeat && beat <= range.startBeat + 1e-9)
    ) {
      scheduled.add(index);
      return true;
    }

    const when = beatWhen(segmentStart);
    if (when > context.currentTime + SCHEDULE_AHEAD_SECONDS) {
      return true;
    }

    const duration = durationBetweenBeats(segmentStart, segmentEnd);
    if (duration <= 0) {
      scheduled.add(index);
      return true;
    }

    scheduleSource(note, index, now, segmentStart, duration);
    return true;
  }

  // Keep loop boundaries on the original timeline, including when a timer wakes
  // after the downbeat. Queue the next iteration before crossing the boundary.
  function scheduleLoop(repeat, now, horizon) {
    const { startBeat, endBeat } = repeat;
    const period = durationBetweenBeats(startBeat, endBeat);
    if (!Number.isFinite(period) || period <= 0) return;
    loopWindows ??= {
      origin: beatWhen(startBeat),
      period,
      startSeconds: beatToSeconds(currentPlan, startBeat, selectedTempoBpm),
      initialBeat: anchorBeat,
      seen: new Map([[0, scheduled]]),
    };
    const { origin, seen } = loopWindows;
    const cycle = Math.max(0, Math.floor((now - origin + 1e-9) / period));
    if (cycle > 0) {
      anchorTime = origin + cycle * period;
      anchorBeat = startBeat;
    }
    for (const id of seen.keys()) if (id < cycle) seen.delete(id);
    // Bound work even for a malformed near-zero duration.
    for (let id = cycle; id < cycle + 16 && origin + id * period <= horizon + 1e-9; id++) {
      const whenAt = beat => origin + id * period + durationBetweenBeats(startBeat, beat);
      if (!seen.has(id)) seen.set(id, new Set());
      const queued = seen.get(id);
      const from = id === 0 ? Math.max(loopWindows.initialBeat, startBeat) : startBeat;
      metronome.window(context, currentPlan, from, whenAt, now, horizon, endBeat, repeat, id > cycle);
      for (let i = 0; i < currentPlan.notes.length; i++) {
        const note = currentPlan.notes[i];
        if (note.startBeat >= endBeat) break;
        if (note.startBeat < from || queued.has(i)) continue;
        const when = whenAt(note.startBeat);
        if (when > horizon) break;
        if (when < now - 1e-8) continue;
        const duration = durationBetweenBeats(note.startBeat, Math.min(endBeat, note.startBeat + note.durationBeats));
        scheduleSource(note, i, now, note.startBeat, duration, when, queued, id);
      }
    }
  }

  function scheduleWindow() {
    if (
      !playing ||
      currentPlan === null ||
      context === null
    ) {
      return;
    }

    const now = context.currentTime;
    const horizon = now + SCHEDULE_AHEAD_SECONDS;
    if (preparation) {
      if (!preparation.update(now)) preparation = null;
      else if (anchorTime > horizon) return;
    }
    let beat = currentBeatSnapshot();

    if (
      activeRange !== null &&
      beat >= activeRange.endBeat - 1e-9
    ) {
      completeActiveRange();
      return;
    }

    const repeat = activeRange === null ? repeatMeasure() : null;

    if (repeat && (metronome.enabled || loopWindows)) {
      scheduleLoop(repeat, now, horizon);
      if (!preparation) publishPosition();
      return;
    }
    if (metronome.enabled) {
      const end = activeRange?.endBeat ?? scoreEndBeat(currentPlan);
      if (beat >= end - 1e-9) {
        pausedBeat = end;
        playing = false;
        clearScheduler();
        metronome.cancel(now);
        publishPosition();
        return;
      }
      metronome.window(context, currentPlan, beat, beatWhen, now, horizon, end);
    }
    if (repeat !== null && beat >= repeat.endBeat - 1e-9) {
      stopSources();
      reanchor(repeat.startBeat);
      beat = repeat.startBeat;
    }

    for (let index = 0; index < currentPlan.notes.length; index += 1) {
      if (scheduled.has(index)) {
        continue;
      }

      const note = currentPlan.notes[index];
      const noteEnd = note.startBeat + note.durationBeats;

      if (activeRange !== null) {
        scheduleRangeNote(note, index, now, beat);
        continue;
      }

      if (
        repeat !== null &&
        (
          note.startBeat < repeat.startBeat ||
          note.startBeat >= repeat.endBeat
        )
      ) {
        scheduled.add(index);
        continue;
      }

      if (noteEnd <= beat) {
        scheduled.add(index);
        continue;
      }

      if (note.startBeat < beat) {
        // A note already in progress at resume is intentionally omitted.
        // Future onsets still begin at the preserved musical position.
        scheduled.add(index);
        continue;
      }

      const when = noteWhen(note);

      if (when > horizon) {
        // Validated playback plans are ordered by onset.
        break;
      }

      scheduleNote(note, index, now);
    }

    if (!preparation) publishPosition();
  }

  function ensureScheduler() {
    if (playing && schedulerId === null) {
      schedulerId = clock.setInterval?.(
        scheduleWindow,
        LOOKAHEAD_MS,
      ) ?? null;
    }
  }

  function armEntryClick() {
    if (!metronome.enabled) return;
    const entry = currentPlan.measures[containingMeasureIndex(anchorBeat)];
    if (entry) metronome.window(context, currentPlan, anchorBeat, beatWhen,
      context.currentTime, anchorTime, entry.endBeat, entry, true);
  }

  function scheduleEntry() {
    // Arm the first chord with the clicks, before a delayed timer can miss it.
    // Stay in the entry measure so enabling repeat cannot leak the next bar.
    const index = containingMeasureIndex(anchorBeat);
    const measure = currentPlan.measures?.find(item => item.index === index);
    const notes = currentPlan.notes;
    const first = notes.findIndex(note => note.startBeat >= anchorBeat);
    if (first < 0) return;
    const onset = notes[first].startBeat;
    if (measure && onset >= measure.endBeat) return;
    const now = context.currentTime;
    for (let i = first; i < notes.length && notes[i].startBeat === onset; i++) {
      scheduleNote(notes[i], i, now);
    }
  }

  function startAt(beat, withCountIn = false, changingTempo = false) {
    anchorBeat = Math.max(0, beat);
    pausedBeat = anchorBeat;
    const bpm = tempoAtBeat(currentPlan, anchorBeat) * selectedTempoBpm / currentPlan.referenceTempoBpm;
    const lead = withCountIn
      ? countInPlan(currentPlan, containingMeasureIndex(anchorBeat), countInBars(), bpm)
      : null;
    preparation = lead ? scheduleCountIn(context, lead, onCountIn) : null;
    const leadTime = metronome.enabled && !changingTempo ? .05 : 0;
    anchorTime = preparation?.entry ?? (context.currentTime + leadTime);
    playing = true;
    scheduled = new Set();
    if (preparation) {
      scheduleEntry();
      armEntryClick();
    }
    scheduleWindow();
    ensureScheduler();
  }

  async function resumeContext() {
    if (typeof context?.resume === "function") {
      await context.resume();
    }
  }

  function instrumentFor(note, fallback, partInstruments) {
    if (partInstruments === null) return fallback;
    if (!Object.hasOwn(partInstruments, note.partId)) throw boundedError("audio playback unavailable");
    return partInstruments[note.partId];
  }

  async function prepareVoices(plan, playbackInstrument, partInstruments) {
    const groups = new Map();
    for (const note of plan.notes) {
      const instrumentId = instrumentFor(note, playbackInstrument, partInstruments);
      if (!usesScoreAudioVoice(instrumentId)) throw boundedError("audio playback unavailable");
      if (!groups.has(instrumentId)) groups.set(instrumentId, []);
      groups.get(instrumentId).push(note.midi);
    }
    await Promise.all([...groups].map(([instrumentId, pitches]) => scoreAudioVoice.prepare({ instrumentId, pitches })));
  }

  return Object.freeze({
    isSupported,

    async prepare({ playbackInstrument = null, partInstruments = null } = {}) {
      if (usesScoreAudioVoice(playbackInstrument)) {
        return isSupported(playbackInstrument, partInstruments);
      }
      if (
        typeof sampleBank?.initialize !== "function"
      ) {
        return false;
      }

      try {
        const ready =
          await sampleBank.initialize();
        return ready === true && isSupported();
      } catch {
        return false;
      }
    },

    async play({
      plan,
      tempoBpm,
      playbackInstrument = null,
      sourceRevisionId = null,
      partInstruments = null,
    } = {}) {
      if (
        plan === null ||
        typeof plan !== "object" ||
        !validTempo(tempoBpm)
      ) {
        throw boundedError("audio playback unavailable");
      }

      const requestGeneration = ++generation;
      const requestPreparation = preparationEpoch;
      const nextContext = ensureContext();
      await resumeContext();

      if (generation !== requestGeneration || preparationEpoch !== requestPreparation) {
        return;
      }

      try {
        if (usesScoreAudioVoice(playbackInstrument)) {
          await prepareVoices(plan, playbackInstrument, partInstruments);
        } else {
          await sampleBank.load(nextContext);
        }
      } catch (error) {
        if (generation !== requestGeneration || preparationEpoch !== requestPreparation) return;
        throw error;
      }

      if (generation !== requestGeneration || preparationEpoch !== requestPreparation) {
        return;
      }

      if (activeRange !== null && currentPlan === plan) {
        const beat = currentBeatSnapshot();
        clearScheduler();
        stopSources();
        activeRange = null;
        playing = false;
        pausedBeat = beat;
      }

      if (
        currentPlan !== plan ||
        currentPlaybackInstrument !== playbackInstrument ||
        currentPartInstruments !== partInstruments
      ) {
        clearScheduler();
        stopSources();
        currentPlan = plan;
        currentPlaybackInstrument = playbackInstrument;
        currentPartInstruments = partInstruments;
        currentSourceRevisionId = sourceRevisionId;
        pausedBeat = 0;
        needsCountIn = true;
        repeatMeasureIndex = null;
        activeRange = null;
      } else if (playing) {
        if (selectedTempoBpm !== tempoBpm) {
          this.setTempo(tempoBpm);
        }
        return;
      }

      if (pausedBeat >= scoreEndBeat(plan) - 1e-9) {
        pausedBeat = repeatMeasure()?.startBeat ?? 0;
        needsCountIn = true;
      }
      selectedTempoBpm = tempoBpm;
      startAt(pausedBeat, needsCountIn);
      needsCountIn = false;
    },

    async playRange({
      plan,
      tempoBpm,
      startBeat,
      endBeat,
      playbackInstrument = null,
      sourceRevisionId = null,
      partInstruments = null,
    } = {}) {
      if (
        plan === null ||
        typeof plan !== "object" ||
        !validTempo(tempoBpm) ||
        !validRange(plan, startBeat, endBeat)
      ) {
        throw boundedError("audio playback unavailable");
      }

      if (preparation) {
        clearScheduler();
        stopSources();
        playing = false;
      }
      const requestGeneration = ++generation;
      const requestPreparation = preparationEpoch;
      const nextContext = ensureContext();
      await resumeContext();

      if (generation !== requestGeneration || preparationEpoch !== requestPreparation) {
        return;
      }

      try {
        if (usesScoreAudioVoice(playbackInstrument)) {
          await prepareVoices(plan, playbackInstrument, partInstruments);
        } else {
          await sampleBank.load(nextContext);
        }
      } catch (error) {
        if (generation !== requestGeneration || preparationEpoch !== requestPreparation) return;
        throw error;
      }

      if (generation !== requestGeneration || preparationEpoch !== requestPreparation) {
        return;
      }

      clearScheduler();
      stopSources();

      if (currentPlan !== plan) {
        repeatMeasureIndex = null;
      }

      currentPlan = plan;
      currentPlaybackInstrument = playbackInstrument;
      currentPartInstruments = partInstruments;
      currentSourceRevisionId = sourceRevisionId;
      selectedTempoBpm = tempoBpm;
      activeRange = Object.freeze({ startBeat, endBeat });
      pausedBeat = startBeat;
      needsCountIn = false;
      startAt(startBeat);
    },

    subscribePosition(listener) {
      if (typeof listener !== "function") {
        throw new TypeError("position listener required");
      }

      positionListeners.add(listener);

      return () => {
        positionListeners.delete(listener);
      };
    },

    pause() {
      preparationEpoch += 1;
      if (currentPlan === null || context === null) {
        clearScheduler();
        stopSources();
        return;
      }

      if (preparation && context.currentTime < anchorTime) needsCountIn = true;
      pausedBeat = currentBeatSnapshot();
      playing = false;
      clearScheduler();
      stopSources();
      publishPosition();
    },

    async restart() {
      if (currentPlan === null || context === null) {
        throw boundedError("audio playback unavailable");
      }

      const request = ++preparationEpoch;
      const owner = generation;
      await resumeContext();
      if (request !== preparationEpoch || owner !== generation) return;
      clearScheduler();
      stopSources();
      activeRange = null;
      const repeat = repeatMeasure();
      const restartBeat = repeat?.startBeat ?? 0;
      pausedBeat = restartBeat;
      startAt(restartBeat, true);
      needsCountIn = false;
    },

    setMetronome(mode) {
      if (!metronome.select(mode, context?.currentTime ?? 0) || !playing) return;
      if (preparation && context.currentTime < anchorTime) armEntryClick();
      scheduleWindow();
    },

    setTempo(bpm) {
      if (!validTempo(bpm) || currentPlan === null) {
        throw new TypeError("tempo out of range");
      }

      if (!playing) {
        selectedTempoBpm = bpm;
        return;
      }

      const countAgain = preparation !== null && context.currentTime < anchorTime;
      const beat = currentBeatSnapshot();
      clearScheduler();
      stopSources();
      selectedTempoBpm = bpm;
      pausedBeat = beat;
      startAt(beat, countAgain, true);
    },

    setMeasureRepeatEnabled(enabled) {
      if (typeof enabled !== "boolean") {
        throw new TypeError("repeat enabled must be boolean");
      }

      if (!enabled) {
        if (repeatMeasureIndex === null) {
          return;
        }

        const beat = currentBeatSnapshot();
        repeatMeasureIndex = null;

        if (playing && context !== null && !preparation) {
          clearScheduler();
          stopSources();
          reanchor(beat);
          scheduleWindow();
          ensureScheduler();
        }

        return;
      }

      if (
        currentPlan === null ||
        !Array.isArray(currentPlan.measures) ||
        currentPlan.measures.length === 0
      ) {
        throw boundedError("measure repeat unavailable");
      }

      if (repeatMeasureIndex !== null) {
        return;
      }

      const beat = currentBeatSnapshot();
      const index = containingMeasureIndex(beat);

      if (index === null) {
        throw boundedError("measure repeat unavailable");
      }

      repeatMeasureIndex = index;

      if (playing && context !== null && !preparation) {
        clearScheduler();
        stopSources();
        reanchor(beat);
        scheduleWindow();
        ensureScheduler();
      }
    },

    getRepeatMeasureIndex() {
      return repeatMeasureIndex;
    },

    getCurrentBeat() {
      return currentBeatSnapshot();
    },

    dispose() {
      generation += 1;

      if (playing) {
        pausedBeat = currentBeatSnapshot();
      }
      playing = false;
      clearScheduler();
      stopSources();
      currentPlan = null;
      currentPlaybackInstrument = null;
      currentPartInstruments = null;
      currentSourceRevisionId = null;
      selectedTempoBpm = null;
      repeatMeasureIndex = null;
      activeRange = null;
      pausedBeat = 0;
      anchorBeat = 0;
      anchorTime = 0;
      publishPosition();
    },
  });
}

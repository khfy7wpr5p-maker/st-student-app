import { metronomeTicks, meterAt } from "./musicXmlMeter.js";
import { scheduleClick } from "./countInAudio.js";

const EPSILON = 1e-8;

// A moving audio window, never a timer per tick or a playlist for the entire score.
export function createMetronome(onMeter, minimumLead) {
  let mode = "off";
  let lastTime = -Infinity;
  let available = null;
  const pending = new Map();

  function notify(value) {
    if (available === value) return;
    available = value;
    try { onMeter?.(value); } catch { /* The transport does not depend on the view. */ }
  }

  function cancel(now) {
    for (const [source, when] of pending) {
      if (when + .04 > now) {
        try { source.stop(now); } catch { /* Already ended. */ }
      }
    }
    pending.clear();
    lastTime = -Infinity;
    notify(null);
  }

  function schedule(context, plan, measure, whenAt, now, horizon, startBeat, endBeat) {
    for (const tick of metronomeTicks(plan, measure.index, mode)) {
      const beat = measure.startBeat + tick.offset;
      if (beat < startBeat - EPSILON) continue;
      if (beat >= endBeat - EPSILON) break;
      const when = whenAt(beat);
      if (when > horizon + EPSILON) break;
      if (when < now - EPSILON || when <= lastTime + EPSILON) continue;
      const onset = Math.max(when, now + minimumLead());
      const node = scheduleClick(context, onset, tick.accent);
      pending.set(node, onset);
      lastTime = when;
    }
  }

  return {
    get enabled() { return mode !== "off"; },
    select(value, now) {
      if (!["off", "main", "eighth"].includes(value) || mode === value) return false;
      cancel(now);
      mode = value;
      // A live switch never replays a pulse already heard at this instant.
      lastTime = now;
      return true;
    },
    cancel,
    window(context, plan, beat, whenAt, now, horizon, endBeat, loop = null, future = false) {
      if (mode === "off") return;
      for (const [node, when] of pending) {
        if (when + .04 <= now) pending.delete(node);
      }
      const measures = plan.measures;
      let low = 0, high = measures.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (measures[mid].endBeat <= beat + EPSILON) low = mid + 1;
        else high = mid;
      }
      const current = loop ?? measures[low];
      if (!future) notify(!!current && !!meterAt(plan, current.index));
      try {
        if (loop) return schedule(context, plan, loop, whenAt, now, horizon, beat, endBeat);
        for (let i = low; i < measures.length; i++) {
          const measure = measures[i];
          if (measure.startBeat >= endBeat || whenAt(measure.startBeat) > horizon) break;
          schedule(context, plan, measure, whenAt, now, horizon, beat, endBeat);
        }
      } catch {
        // An unavailable oscillator must never stop a playable piece.
        cancel(now);
        notify(false);
      }
    },
  };
}

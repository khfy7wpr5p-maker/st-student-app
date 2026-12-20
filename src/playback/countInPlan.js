import { meterAt } from "./musicXmlMeter.js";

export function countInPlan(plan, index, bars, bpm) {
  if (![1, 2, 4].includes(bars)) return null;
  const meter = meterAt(plan, index);
  if (!meter || !Number.isFinite(bpm) || bpm <= 0) {
    return { neutral: true, seconds: 3, ticks: [0, 1, 2].map(at => ({ at, accent: 0, beat: 3-at, bar: 1 })) };
  }
  const { size, unit, groups, missing } = meter;
  const interval = (60 / bpm) * (4 / unit);
  // A pickup plays in the final bar instead of its last clicks.
  const pulses = missing ? (bars - 1) * size + missing : bars * size;
  const ticks = [];
  const accents = new Set();
  let offset = 0;
  for (const length of groups) {
    accents.add(offset);
    offset += length;
  }
  for (let i = 0; i < pulses - 1e-8; i++) {
    const within = i % size;
    ticks.push({
      at: i * interval, bar: Math.floor(i / size) + 1, beat: within + 1,
      accent: within === 0 ? 2 : accents.has(within) ? 1 : 0,
    });
  }
  return { neutral: false, seconds: pulses * interval, ticks, bars, meter: meter.beats + "/" + unit };
}

import { childrenNamed, elementChildren, localNameOf, textOf } from "./musicXmlPlaybackDom.js";

// Meter is advisory. Never add fields to the authoritative playback contract.
const meters = new WeakMap();

function readTime(time) {
  const children = elementChildren(time);
  if (children.length !== 2 || localNameOf(children[0]) !== "beats" ||
      localNameOf(children[1]) !== "beat-type" || time.hasAttribute("number")) return null;
  const beats = textOf(children[0]).split("+").map(value => value.trim()).join("+");
  const unit = Number(textOf(children[1]));
  if (!/^\d{1,2}(\+\d{1,2}){0,15}$/.test(beats) || ![2,4,8].includes(unit)) return null;
  const groups = beats.split("+").map(Number);
  const size = groups.reduce((a,b) => a+b, 0);
  if (groups.includes(0) || size > 16) return null;
  if (groups.length === 1 && unit === 8 && [6,12].includes(size)) {
    return { beats, unit, size, groups: Array(size / 3).fill(3) };
  }
  return { beats, unit, size, groups };
}

function measureMeter(measure, previous) {
  if (!measure) return null;
  let meter = previous;
  let seenTime = false;
  for (const child of elementChildren(measure)) {
    const name = localNameOf(child);
    if (["note", "forward", "backup"].includes(name)) break;
    if (name !== "attributes") continue;
    const times = childrenNamed(child, "time");
    if (!times.length) continue;
    if (seenTime || times.length !== 1) return null;
    seenTime = true;
    meter = readTime(times[0]);
  }
  return meter;
}

// Some exports declare time only in the melody. An omitted signature can
// share the score's meter. An explicit unsupported one (null) cannot.
function sharedMeter(signatures, aligned) {
  const declared = signatures.filter(m => m !== undefined);
  if (!aligned && declared.length !== signatures.length) return null;
  const meter = declared[0];
  if (!meter || declared.some(m => m?.beats !== meter.beats || m.unit !== meter.unit)) return null;
  return meter;
}

export function attachMeters(plan, parts, alignedBars) {
  const inherited = parts.map(() => undefined);
  const result = plan.measures.map(({index, startBeat, endBeat}) => {
    const signatures = parts.map((part, i) => {
      inherited[i] = measureMeter(part.measures[index], inherited[i]);
      return inherited[i];
    });
    const meter = sharedMeter(signatures, alignedBars[index]);
    if (!meter) return null;
    const length = (endBeat - startBeat) * meter.unit / 4;
    const missing = meter.size - length;
    if (Math.abs(missing) < 1e-8) return { ...meter, missing: 0 };
    const pickup = index === 0 && missing > 0 && parts.every(p => {
      const m = p.measures[index];
      return m.getAttribute("implicit") === "yes" && m.getAttribute("number") === "0";
    });
    return pickup ? { ...meter, missing } : null;
  });
  meters.set(plan, result);
  return plan;
}

export function copyMeters(source, target) {
  const data = meters.get(source);
  if (data && source.measures.length === target.measures.length &&
    source.measures.every((m,i) => m.index === target.measures[i].index &&
      m.startBeat === target.measures[i].startBeat && m.endBeat === target.measures[i].endBeat)) {
    meters.set(target, data);
  }
}

export function meterAt(plan, index) {
  return meters.get(plan)?.[index] ?? null;
}

// Offsets are quarter beats from the actual measure start, including any pickup.
export function metronomeTicks(plan, index, mode) {
  const meter = meterAt(plan, index);
  if (!meter || (mode !== "main" && mode !== "eighth")) return [];
  const { size, unit, groups, missing } = meter;
  const grouped = groups.length > 1;
  const groupStarts = new Set();
  let cursor = 0;
  for (const length of groups) {
    groupStarts.add(cursor);
    cursor += length;
  }

  const ticks = [];
  const step = mode === "eighth" ? unit / 8 : 1;
  for (let pulse = 0; pulse < size; pulse += step) {
    if (pulse < missing - 1e-8) continue;
    if (mode === "main" && grouped && !groupStarts.has(pulse)) continue;
    let accent = 0;
    if (pulse === 0) accent = 2;
    else if (grouped && groupStarts.has(pulse)) accent = 1;
    else if (!grouped && unit !== 8 && Number.isInteger(pulse)) {
      accent = unit === 4 && size === 4 && pulse !== 2 ? 0 : 1;
    }
    ticks.push({ offset: Math.max(0, (pulse - missing) * 4 / unit), accent });
  }
  return ticks;
}

import test from "node:test";
import assert from "node:assert/strict";

import { createWebAudioPianoEngine } from "../src/playback/webAudioPianoEngine.js";

function makePlan() {
  return Object.freeze({
    schemaVersion: 1,
    quality: "APPROXIMATE",
    packageId: "pkg-a",
    referenceTempoBpm: 120,
    tempoMap: Object.freeze([
      Object.freeze({ beat: 0, bpm: 120 }),
      Object.freeze({ beat: 4, bpm: 60 }),
    ]),
    measures: Object.freeze([
      Object.freeze({ index: 0, startBeat: 0, endBeat: 4 }),
      Object.freeze({ index: 1, startBeat: 4, endBeat: 8 }),
    ]),
    notes: Object.freeze([
      Object.freeze({ startBeat: 0, durationBeats: 1, midi: 60, measureIndex: 0, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 2, durationBeats: 1, midi: 62, measureIndex: 0, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 4, durationBeats: 1, midi: 64, measureIndex: 1, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 6, durationBeats: 1, midi: 65, measureIndex: 1, partId: "P1", voice: "1" }),
    ]),
  });
}

function makeClock() {
  let nextId = 1;
  const callbacks = new Map();

  return {
    setInterval(fn, ms) {
      const id = nextId++;
      callbacks.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      callbacks.delete(id);
    },
    tick() {
      for (const { fn } of [...callbacks.values()]) {
        fn();
      }
    },
    get activeCount() {
      return callbacks.size;
    },
  };
}

test('scheduler forwards optional dynamics and legacy sample envelope applies zero',async()=>{
 for(const playbackInstrument of ['VIOLIN',null]){
  const context=makeAudioContext(),calls=[];
  const engine=createWebAudioPianoEngine({audioContextFactory:()=>context,sampleBank:makeSampleBank(),clock:makeClock(),scoreAudioVoice:{isSupported:()=>true,prepare:async()=>true,scheduleNote:r=>calls.push(r),stopAll(){}}});
  const plan={...makePlan(),notes:[{...makePlan().notes[0],velocity:0}]};
  await engine.play({plan,tempoBpm:120,playbackInstrument});
  if(playbackInstrument)assert.equal(calls[0].velocity,0);
  else assert.ok(context.gains.slice(1).every(g=>g.events.every(([kind,value])=>value===0)));
 }
});

test('pause during cold preparation invalidates play before any note starts',async()=>{
 let finish;const context=makeAudioContext(),calls=[];
 const preparing=new Promise(r=>{finish=r;});
 const engine=createWebAudioPianoEngine({audioContextFactory:()=>context,sampleBank:makeSampleBank(),clock:makeClock(),scoreAudioVoice:{isSupported:()=>true,prepare:()=>preparing,scheduleNote:n=>calls.push(n),stopAll(){}}});
 const play=engine.play({plan:makePlan(),tempoBpm:120,playbackInstrument:'VIOLIN'});
 await new Promise(r=>setImmediate(r));engine.pause();finish(true);await play;
 assert.equal(calls.length,0);assert.equal(engine.getCurrentBeat(),0);
});

function makeAudioContext() {
  const sources = [];
  const gains = [];

  const context = {
    currentTime: 0,
    destination: { kind: "destination" },
    resumeCount: 0,
    async resume() {
      this.resumeCount += 1;
    },
    createGain() {
      const events = [];
      const node = {
        connectedTo: null,
        connect(target) {
          this.connectedTo = target;
        },
        gain: {
          value: 1,
          setValueAtTime(value, when) {
            events.push(["set", value, when]);
          },
          linearRampToValueAtTime(value, when) {
            events.push(["ramp", value, when]);
          },
        },
        events,
      };
      gains.push(node);
      return node;
    },
    createBufferSource() {
      const node = {
        buffer: null,
        playbackRate: { value: 1 },
        connectedTo: null,
        starts: [],
        stops: [],
        connect(target) {
          this.connectedTo = target;
        },
        start(...args) {
          this.starts.push(args);
        },
        stop(...args) {
          this.stops.push(args);
        },
      };
      sources.push(node);
      return node;
    },
    sources,
    gains,
  };

  return context;
}

function makeSampleBank() {
  return {
    loadCount: 0,
    isConfigured() {
      return true;
    },
    async load() {
      this.loadCount += 1;
    },
    resolveMidi(midi) {
      return {
        buffer: { midi },
        playbackRate: midi === 65 ? 2 : 1,
        referenceMidi: midi === 65 ? 53 : midi,
      };
    },
  };
}

test("engine support check does not create AudioContext", () => {
  let created = 0;
  const sampleBank = makeSampleBank();
  const engine = createWebAudioPianoEngine({
    audioContextFactory() {
      created += 1;
      return makeAudioContext();
    },
    sampleBank,
    clock: makeClock(),
  });

  assert.equal(engine.isSupported(), true);
  assert.equal(created, 0);
});

test("tempo map schedules beat 0/2/4/6 at 0/1/2/4 seconds", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const sampleBank = makeSampleBank();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank,
    clock,
  });

  await engine.play({ plan: makePlan(), tempoBpm: 120 });
  assert.equal(context.resumeCount, 1);
  assert.equal(sampleBank.loadCount, 1);
  assert.equal(context.sources.length, 1);
  assert.equal(context.sources[0].starts[0][0], 0);

  context.currentTime = 0.8;
  clock.tick();
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[1].starts[0][0], 1);

  context.currentTime = 1.8;
  clock.tick();
  assert.equal(context.sources.length, 3);
  assert.equal(context.sources[2].starts[0][0], 2);

  context.currentTime = 3.8;
  clock.tick();
  assert.equal(context.sources.length, 4);
  assert.equal(context.sources[3].starts[0][0], 4);
});

test("selected violin uses the shared transport clock through the score-audio voice lane", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const calls = [];
  const scoreAudioVoice = {
    isSupported(value) {
      return value === "VIOLIN";
    },
    async prepare(value) {
      calls.push(["prepare", value]);
      return true;
    },
    scheduleNote(value) {
      calls.push(["note", value]);
    },
    stopAll() {
      calls.push(["stopAll"]);
    },
  };
  const sampleBank = makeSampleBank();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank,
    scoreAudioVoice,
    clock,
  });

  assert.equal(engine.isSupported("VIOLIN"), true);
  await engine.play({
    plan: makePlan(),
    tempoBpm: 120,
    playbackInstrument: "VIOLIN",
    sourceRevisionId: "rev-a",
  });

  assert.equal(sampleBank.loadCount, 0);
  assert.equal(context.sources.length, 0);
  assert.deepEqual(calls[0], ["prepare", {
    instrumentId: "VIOLIN",
    pitches: [60, 62, 64, 65],
  }]);
  const first = calls.find(([name]) => name === "note")[1];
  assert.equal(first.startTimeSeconds, 0.02);
  assert.equal(first.instrumentId, "VIOLIN");
  assert.equal(first.sourceRevisionId, "rev-a");

  context.currentTime = 0.8;
  clock.tick();
  const notes = calls.filter(([name]) => name === "note");
  assert.equal(notes[1][1].startTimeSeconds, 1);
});

test("explicit grand piano uses the score-audio voice lane", async () => {
  const context = makeAudioContext();
  const sampleBank = makeSampleBank();
  const scoreAudioCalls = [];
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank,
    scoreAudioVoice: {
      isSupported() { return true; },
      async prepare(value) { scoreAudioCalls.push(value); },
      scheduleNote(value) { scoreAudioCalls.push(value); },
      stopAll() {},
    },
    clock: makeClock(),
  });

  await engine.play({
    plan: makePlan(),
    tempoBpm: 120,
    playbackInstrument: "GRAND_PIANO",
  });

  assert.equal(sampleBank.loadCount, 0);
  assert.equal(context.sources.length, 0);
  assert.deepEqual(scoreAudioCalls[0], {
    instrumentId: "GRAND_PIANO",
    pitches: [60, 62, 64, 65],
  });
  assert.equal(scoreAudioCalls[1].instrumentId, "GRAND_PIANO");
});

test("selected tempo scales timing without changing sample playbackRate", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.play({ plan: makePlan(), tempoBpm: 60 });

  context.currentTime = 1.8;
  clock.tick();
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[1].starts[0][0], 2);

  context.currentTime = 3.8;
  clock.tick();
  assert.equal(context.sources.length, 3);
  assert.equal(context.sources[2].starts[0][0], 4);

  context.currentTime = 7.8;
  clock.tick();
  assert.equal(context.sources.length, 4);
  const fSource = context.sources.find((source) => source.buffer.midi === 65);
  assert.equal(fSource.starts[0][0], 8);
  assert.equal(fSource.playbackRate.value, 2);
});

test("pause preserves musical beat and play resumes without duplicate schedulers", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const plan = makePlan();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.play({ plan, tempoBpm: 120 });
  assert.equal(clock.activeCount, 1);

  await engine.play({ plan, tempoBpm: 120 });
  assert.equal(clock.activeCount, 1);

  context.currentTime = 0.75;
  engine.pause();
  assert.ok(Math.abs(engine.getCurrentBeat() - 1.5) < 1e-9);
  assert.equal(clock.activeCount, 0);
  assert.ok(context.sources.every((source) => source.stops.length >= 1));

  await engine.play({ plan, tempoBpm: 120 });
  assert.ok(Math.abs(engine.getCurrentBeat() - 1.5) < 1e-9);
  assert.equal(clock.activeCount, 1);
});

test("restart resets score beat to zero and starts from zero", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const plan = makePlan();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.play({ plan, tempoBpm: 120 });
  context.currentTime = 0.75;
  engine.pause();
  assert.ok(engine.getCurrentBeat() > 1);

  await engine.restart();

  assert.equal(engine.getCurrentBeat(), 0);
  assert.equal(clock.activeCount, 1);
  const lastSource = context.sources.at(-1);
  assert.equal(lastSource.buffer.midi, 60);
  assert.equal(lastSource.starts[0][0], context.currentTime);
});

test("starting a different plan stops sources from previous plan", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });
  const first = makePlan();
  const second = Object.freeze({
    ...makePlan(),
    packageId: "pkg-b",
    notes: Object.freeze([
      Object.freeze({ startBeat: 0, durationBeats: 1, midi: 67, measureIndex: 0, partId: "P1", voice: "1" }),
    ]),
  });

  await engine.play({ plan: first, tempoBpm: 120 });
  const oldSource = context.sources[0];

  await engine.play({ plan: second, tempoBpm: 120 });

  assert.ok(oldSource.stops.length >= 1);
  assert.equal(context.sources.at(-1).buffer.midi, 67);
  assert.equal(clock.activeCount, 1);
});

test("note scheduling creates click-safe envelope and conservative master gain", async () => {
  const context = makeAudioContext();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock: makeClock(),
  });

  await engine.play({ plan: makePlan(), tempoBpm: 120 });

  const master = context.gains[0];
  const noteGain = context.gains[1];
  assert.equal(master.gain.value, 0.16);
  assert.deepEqual(noteGain.events[0], ["set", 0, 0]);
  assert.deepEqual(noteGain.events[1], ["ramp", 1, 0.005]);
  assert.equal(noteGain.events.at(-1)[0], "ramp");
  assert.equal(noteGain.events.at(-1)[1], 0);
});


function makeRepeatPlan() {
  return Object.freeze({
    schemaVersion: 1,
    quality: "APPROXIMATE",
    packageId: "pkg-repeat",
    referenceTempoBpm: 120,
    tempoMap: Object.freeze([Object.freeze({ beat: 0, bpm: 120 })]),
    measures: Object.freeze([
      Object.freeze({ index: 0, startBeat: 0, endBeat: 2 }),
      Object.freeze({ index: 1, startBeat: 2, endBeat: 4 }),
      Object.freeze({ index: 2, startBeat: 4, endBeat: 6 }),
    ]),
    notes: Object.freeze([
      Object.freeze({ startBeat: 0, durationBeats: 1, midi: 60, measureIndex: 0, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 2, durationBeats: 1, midi: 62, measureIndex: 1, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 4, durationBeats: 1, midi: 67, measureIndex: 2, partId: "P1", voice: "1" }),
    ]),
  });
}

test("measure repeat captures first measure before playback advances", async () => {
  const context = makeAudioContext();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock: makeClock(),
  });

  await engine.play({ plan: makeRepeatPlan(), tempoBpm: 120 });
  engine.setMeasureRepeatEnabled(true);

  assert.equal(engine.getRepeatMeasureIndex(), 0);
});

test("measure repeat captures current measure, wraps, and restart uses captured start", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.play({ plan: makeRepeatPlan(), tempoBpm: 120 });
  context.currentTime = 1.25;
  engine.setMeasureRepeatEnabled(true);

  assert.equal(engine.getRepeatMeasureIndex(), 1);
  assert.ok(Math.abs(engine.getCurrentBeat() - 2.5) < 1e-9);

  context.currentTime = 2;
  clock.tick();

  assert.ok(Math.abs(engine.getCurrentBeat() - 2) < 1e-9);
  assert.equal(context.sources.at(-1).buffer.midi, 62);

  context.currentTime = 2.4;
  await engine.restart();

  assert.equal(engine.getCurrentBeat(), 2);
  assert.equal(context.sources.at(-1).buffer.midi, 62);
  assert.equal(context.sources.at(-1).starts[0][0], 2.4);
});

test("disabling repeat after a wrap continues into following measure", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.play({ plan: makeRepeatPlan(), tempoBpm: 120 });
  context.currentTime = 1.25;
  engine.setMeasureRepeatEnabled(true);
  context.currentTime = 2;
  clock.tick();

  context.currentTime = 2.25;
  engine.setMeasureRepeatEnabled(false);
  assert.equal(engine.getRepeatMeasureIndex(), null);

  context.currentTime = 2.9;
  clock.tick();

  const nextMeasure = context.sources.find(
    (source) => source.buffer.midi === 67,
  );
  assert.ok(nextMeasure);
  assert.ok(Math.abs(nextMeasure.starts[0][0] - 3) < 1e-9);
});

test("measure repeat cannot enable without validated measure ranges", async () => {
  const context = makeAudioContext();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock: makeClock(),
  });
  const plan = Object.freeze({
    ...makeRepeatPlan(),
    measures: Object.freeze([]),
  });

  await engine.play({ plan, tempoBpm: 120 });

  assert.throws(
    () => engine.setMeasureRepeatEnabled(true),
    /measure repeat unavailable/,
  );
});


test("engine reports unsupported without creating AudioContext when constructor boundary is absent", () => {
  let created = 0;
  const engine = createWebAudioPianoEngine({
    audioContextFactory() {
      created += 1;
      return makeAudioContext();
    },
    audioContextSupported: false,
    sampleBank: makeSampleBank(),
    clock: makeClock(),
  });

  assert.equal(engine.isSupported(), false);
  assert.equal(created, 0);
});


test("engine prepare can restore sample-bank support without creating AudioContext", async () => {
  let configured = false;
  let created = 0;
  const sampleBank = {
    isConfigured() {
      return configured;
    },
    async initialize() {
      configured = true;
      return true;
    },
    async load() {},
    resolveMidi() {
      return {
        buffer: {},
        playbackRate: 1,
        referenceMidi: 60,
      };
    },
  };
  const engine = createWebAudioPianoEngine({
    audioContextFactory() {
      created += 1;
      return makeAudioContext();
    },
    sampleBank,
    clock: makeClock(),
  });

  assert.equal(engine.isSupported(), false);
  assert.equal(await engine.prepare(), true);
  assert.equal(engine.isSupported(), true);
  assert.equal(created, 0);
});


function makeRangePlan() {
  return Object.freeze({
    schemaVersion: 1,
    quality: "APPROXIMATE",
    packageId: "pkg-range",
    referenceTempoBpm: 120,
    tempoMap: Object.freeze([Object.freeze({ beat: 0, bpm: 120 })]),
    measures: Object.freeze([
      Object.freeze({ index: 0, startBeat: 0, endBeat: 2 }),
      Object.freeze({ index: 1, startBeat: 2, endBeat: 4 }),
      Object.freeze({ index: 2, startBeat: 4, endBeat: 6 }),
    ]),
    notes: Object.freeze([
      Object.freeze({ startBeat: 0, durationBeats: 1, midi: 55, measureIndex: 0, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 1, durationBeats: 2, midi: 60, measureIndex: 0, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 2.5, durationBeats: 2, midi: 62, measureIndex: 1, partId: "P1", voice: "1" }),
      Object.freeze({ startBeat: 4, durationBeats: 1, midi: 67, measureIndex: 2, partId: "P1", voice: "1" }),
    ]),
  });
}

test("one-shot range retriggers overlap at range start and clips every source at range end", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.playRange({
    plan: makeRangePlan(),
    tempoBpm: 120,
    startBeat: 2,
    endBeat: 4,
  });

  assert.equal(engine.getCurrentBeat(), 2);
  assert.equal(engine.getRepeatMeasureIndex(), null);
  assert.equal(clock.activeCount, 1);

  const overlap = context.sources.find((source) => source.buffer.midi === 60);
  const inside = context.sources.find((source) => source.buffer.midi === 62);
  const after = context.sources.find((source) => source.buffer.midi === 67);

  assert.ok(overlap);
  assert.deepEqual(overlap.starts[0], [0]);
  assert.deepEqual(overlap.stops[0], [0.5]);
  assert.ok(inside);
  assert.deepEqual(inside.starts[0], [0.25]);
  assert.deepEqual(inside.stops[0], [1]);
  assert.equal(after, undefined);

  context.currentTime = 1.01;
  clock.tick();

  assert.equal(engine.getCurrentBeat(), 4);
  assert.equal(clock.activeCount, 0);
});

test("second range request atomically replaces the first without repeat wrapping", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const plan = makeRangePlan();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });

  await engine.playRange({
    plan,
    tempoBpm: 120,
    startBeat: 0,
    endBeat: 2,
  });
  const firstSources = [...context.sources];

  context.currentTime = 0.1;
  await engine.playRange({
    plan,
    tempoBpm: 120,
    startBeat: 2,
    endBeat: 4,
  });

  assert.ok(firstSources.every((source) => source.stops.length >= 1));
  assert.equal(engine.getRepeatMeasureIndex(), null);
  assert.equal(clock.activeCount, 1);
  assert.ok(Math.abs(engine.getCurrentBeat() - 2) < 1e-9);

  context.currentTime = 1.11;
  clock.tick();
  assert.equal(engine.getCurrentBeat(), 4);
  assert.equal(clock.activeCount, 0);

  context.currentTime = 5;
  clock.tick();
  assert.equal(engine.getCurrentBeat(), 4);
});

test("position subscription publishes scheduler-owned coherent range snapshots", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });
  const snapshots = [];
  const unsubscribe = engine.subscribePosition((snapshot) => {
    snapshots.push(snapshot);
  });

  await engine.playRange({
    plan: makeRangePlan(),
    tempoBpm: 120,
    startBeat: 2,
    endBeat: 4,
  });
  const activeGeneration = snapshots.at(-1).generation;
  assert.deepEqual(snapshots.at(-1), {
    generation: activeGeneration,
    beat: 2,
    playing: true,
  });

  context.currentTime = 0.25;
  clock.tick();
  assert.deepEqual(snapshots.at(-1), {
    generation: activeGeneration,
    beat: 2.5,
    playing: true,
  });

  context.currentTime = 1.01;
  clock.tick();
  assert.deepEqual(snapshots.at(-1), {
    generation: activeGeneration,
    beat: 4,
    playing: false,
  });

  const beforeUnsubscribe = snapshots.length;
  unsubscribe();
  engine.dispose();
  clock.tick();
  assert.equal(snapshots.length, beforeUnsubscribe);
});

test("pause restart and dispose publish bounded generation-aware position state", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });
  const snapshots = [];
  engine.subscribePosition((snapshot) => snapshots.push(snapshot));

  await engine.play({ plan: makePlan(), tempoBpm: 120 });
  const playGeneration = snapshots.at(-1).generation;
  assert.equal(snapshots.at(-1).playing, true);

  context.currentTime = 0.5;
  engine.pause();
  assert.deepEqual(snapshots.at(-1), {
    generation: playGeneration,
    beat: 1,
    playing: false,
  });

  await engine.restart();
  assert.deepEqual(snapshots.at(-1), {
    generation: playGeneration,
    beat: 0,
    playing: true,
  });

  engine.dispose();
  const disposed = snapshots.at(-1);
  assert.ok(disposed.generation > playGeneration);
  assert.deepEqual(disposed, {
    generation: disposed.generation,
    beat: 0,
    playing: false,
  });
  assert.equal(clock.activeCount, 0);

  const count = snapshots.length;
  clock.tick();
  assert.equal(snapshots.length, count);
});

test("position listener exceptions cannot break playback scheduling", async () => {
  const context = makeAudioContext();
  const clock = makeClock();
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context,
    sampleBank: makeSampleBank(),
    clock,
  });
  engine.subscribePosition(() => {
    throw new Error("listener secret");
  });

  await engine.play({ plan: makePlan(), tempoBpm: 120 });
  context.currentTime = 0.8;

  assert.doesNotThrow(() => clock.tick());
  assert.equal(clock.activeCount, 1);
});

function countingEngine(scoreAudioVoice = null) {
  const context = makeAudioContext();
  const clock = makeClock();
  const clicks = [], frames = [], positions = [];
  context.createOscillator = () => {
    const oscillator = { frequency: {}, connect() {}, start(at) { this.at = at; }, stop(at) { this.end = at; } };
    clicks.push(oscillator);
    return oscillator;
  };
  const engine = createWebAudioPianoEngine({
    audioContextFactory: () => context, sampleBank: makeSampleBank(), clock, scoreAudioVoice,
    countInBars: () => 2, onCountIn: frame => frames.push(frame),
  });
  engine.subscribePosition(p => positions.push(p));
  return {engine,context,clock,clicks,frames,positions,play:{plan:makePlan(),tempoBpm:120}};
}

test("neutral preparation gates follow, pre-schedules downbeat, and skips resume", async () => {
  const {engine,context,clock,clicks,frames,positions,play} = countingEngine();
  await engine.play(play);
  await engine.play(play);
  assert.equal(clicks.length,3);
  const entry = clicks[0].at + 3;
  assert.deepEqual(context.sources.map(source => source.starts), [[[entry]]]);
  context.currentTime = entry - .15;
  clock.tick();
  assert.equal(context.sources[0].starts[0][0],entry);
  assert.equal(positions.length,0);
  context.currentTime = entry + .1;
  clock.tick();
  assert.equal(positions.at(-1).playing,true);
  assert.equal(frames.at(-1),null);
  engine.pause();
  await engine.play(play);
  assert.equal(clicks.length,3);
  await engine.restart();
  assert.equal(clicks.length,6);
});

test("repeat preserves preparation, tempo replaces it, cancellation silences future sources", async () => {
  const {engine,context,clock,clicks,frames,play} = countingEngine();
  await engine.play(play);
  engine.setMeasureRepeatEnabled(true);
  assert.equal(clicks.length,3);
  assert.equal(context.sources.length,1);
  context.currentTime=.2;
  engine.setTempo(80);
  assert.equal(clicks.length,6);
  assert.equal(clicks[2].end,.2);
  assert.equal(context.sources[0].stops.at(-1)[0], .2);
  engine.pause();
  assert.equal(clock.activeCount,0);
  assert.equal(frames.at(-1),null);
  assert.equal(clicks[5].end,.2);
  assert.equal(context.sources[1].stops.at(-1)[0], .2);
  await engine.play(play);
  assert.equal(clicks.length,9);
  engine.dispose();
  assert.equal(clicks[8].end,.2);
  assert.equal(context.sources[2].stops.at(-1)[0], .2);
});

test("cancel a queued downbeat, then start a fresh preparation without a stale note", async () => {
  const {engine,context,clock,clicks,play} = countingEngine();
  await engine.play(play);
  context.currentTime = clicks[0].at + 2.9;
  clock.tick();
  assert.equal(context.sources.length,1);
  engine.pause();
  assert.equal(context.sources[0].stops.at(-1)[0],context.currentTime);
  await engine.play(play);
  assert.equal(clicks.length,6);
  assert.equal(context.sources.length,2);
  assert.equal(context.sources[1].starts[0][0], clicks[3].at + 3);
  await engine.playRange({...play,startBeat:0,endBeat:4});
  assert.equal(clicks[5].end,context.currentTime);
  assert.equal(context.sources[1].stops.at(-1)[0], context.currentTime);
  assert.equal(context.sources.length,3);
});

test("a 350 ms scheduler stall across entry cannot skip or duplicate the first chord", async () => {
  const {engine,context,clock,clicks,play} = countingEngine();
  const [first, ...rest] = play.plan.notes;
  const notes = [first, {...first, midi: 64, partId: "P2"}, ...rest];
  await engine.play({...play, plan: {...play.plan, notes}});
  const entry = clicks[0].at + 3;
  context.currentTime = entry - .30;
  clock.tick();
  context.currentTime = entry + .05;
  clock.tick();
  clock.tick();
  assert.deepEqual(context.sources.map(source => source.starts), [[[entry]], [[entry]]]);
});

test("the first rest is preserved and a later measure is not armed during count-in", async () => {
  const {engine,context,clicks,play} = countingEngine();
  const notes = play.plan.notes.slice(1);
  await engine.play({...play, plan: {...play.plan, notes}});
  assert.deepEqual(context.sources.map(source => source.starts), [[[clicks[0].at + 4]]]);
  engine.pause();
  await engine.play({...play, plan: {...play.plan, notes: notes.slice(1)}});
  engine.setMeasureRepeatEnabled(true);
  assert.equal(context.sources.length, 1);
  engine.dispose();
});

test("piano and violin share one count-in and one entry despite a late first timer", async () => {
  const calls = [];
  const {engine,context,clock,clicks,play} = countingEngine({
    isSupported: () => true,
    prepare: async () => true,
    scheduleNote: note => calls.push([note.instrumentId, note.startTimeSeconds]),
    stopAll() {},
  });
  const first = play.plan.notes[0];
  await engine.play({
    ...play,
    playbackInstrument: "GRAND_PIANO",
    partInstruments: {P1: "GRAND_PIANO", P2: "VIOLIN"},
    plan: {...play.plan, notes: [first, {...first, partId: "P2", midi: 67}]},
  });
  assert.equal(clicks.length, 3);
  const entry = clicks[0].at + 3;
  context.currentTime = entry + .05;
  clock.tick();
  assert.deepEqual(calls, [["GRAND_PIANO", entry], ["VIOLIN", entry]]);
  engine.dispose();
});

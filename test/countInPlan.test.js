import test from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import { compileApproximateMusicXmlPlayback } from "../src/playback/musicXmlApproximatePlayback.js";
import { countInPlan } from "../src/playback/countInPlan.js";

function measure(meter, duration, attrs = "") {
  const [beats, unit] = meter.split("/");
  const time = beats ? `<time><beats>${beats}</beats><beat-type>${unit}</beat-type></time>` : "";
  return `<measure ${attrs}><attributes><divisions>2</divisions>${time}</attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>${duration}</duration></note></measure>`;
}
function score(...parts) {
  const data = "<score-partwise>" + parts.map((p,i) => `<part id="P${i}">${p}</part>`).join("") + "</score-partwise>";
  return compileApproximateMusicXmlPlayback({packageId:"p",content:{score:{format:"musicxml",data}}},
    {parser:{parse:xml=>new DOMParser().parseFromString(xml,"application/xml")}});
}
const plan = (source, bars=2, bpm=80, index=0) => countInPlan(source, index, bars, bpm);
test("two four-four bars leave a full beat after the last click", () => {
  const s = score(measure("4/4",8));
  assert.equal(plan(s,0),null);
  assert.deepEqual(plan(s).ticks.map(t=>t.at),[0,.75,1.5,2.25,3,3.75,4.5,5.25]);
  assert.equal(plan(s).seconds,6);
  assert.equal(plan(s,1,20).seconds,12);
  assert.equal(plan(s,1,300).seconds,.8);
});
test("equal length meters, inherited values and additive accents", () => {
  const s=score(measure("3/4",6)+measure("6/8",6)+measure("",6)+measure("2+2+2+3/8",9));
  assert.equal(plan(s).ticks.length,6);
  assert.equal(plan(s,2,80,1).seconds,4.5);
  assert.deepEqual(plan(s,1,80,2).ticks.map(t=>t.accent),[2,0,0,1,0,0]);
  assert.deepEqual(plan(s,1,80,3).ticks.map(t=>t.accent),[2,0,1,0,1,0,1,0,0]);
});
test("verified pickup replaces the last click, ambiguous or conflicting meter stays neutral", () => {
  const pickup=measure("4/4",2,'implicit="yes" number="0"')+measure("",8);
  assert.equal(plan(score(pickup)).seconds,5.25);
  assert.equal(plan(score(pickup)).ticks.length,7);
  for(const s of [score(measure("4/4",2)), score(measure("",8)), score(measure("6/8",6),measure("3/4",6))]){
    assert.equal(plan(s).seconds,3);
    assert.equal(plan(s).neutral,true);
  }
});

test("FULL timing retains authority and only matching provenance borrows meter", async () => {
  const { createPlaybackPlanResolver } = await import("../src/playback/playbackPlanResolver.js");
  const source = score(measure("4/4",8));
  const pkg = {packageId:"p",content:{score:{format:"musicxml",data:"exact"}}};
  for (const [xml, end, seconds] of [["exact",4,6],["unrelated",4,3],["exact",5,3]]) {
    const resolved = createPlaybackPlanResolver({
      approximateCompiler: () => source,
      trustedTimingProvider: {
        resolveTrustedPlan: () => ({...source,quality:"FULL", measures:[{index:0,startBeat:0,endBeat:end}]}),
        resolveTrustedProvenance: () => ({kind:"EXACT_SCORE_SOURCE",musicXml:xml}),
      },
    }).resolvePackage(pkg);
    assert.equal(resolved.quality,"FULL");
    assert.equal(resolved.measures[0].endBeat,end);
    assert.equal(plan(resolved).seconds,seconds);
  }
});

test("simple, compound and ungrouped meters do not infer unsupported accents", () => {
  for (const [meter, duration, clicks] of [["2/4",4,2],["2/2",8,2],["3/8",3,3],["12/8",12,12],["9/8",9,9]]) {
    const lead = plan(score(measure(meter,duration)),1);
    assert.equal(lead.ticks.length,clicks);
    if (meter === "9/8") assert.ok(lead.ticks.slice(1).every(t => t.accent === 0));
  }
});

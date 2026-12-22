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

test("continuous clicks follow meter, not note attacks or measure duration", async () => {
  const { metronomeTicks } = await import("../src/playback/musicXmlMeter.js");
  const s = score(measure("3/4",6)+measure("6/8",6)+measure("12/8",12)+
    measure("2+2+2+3/8",9)+measure("9/8",9)+measure("2/2",8)+measure("4/4",8));
  const ticks = (i, mode="main") => metronomeTicks(s,i,mode).map(t=>[t.offset,t.accent]);
  assert.deepEqual(ticks(0),[[0,2],[1,1],[2,1]]);
  assert.deepEqual(ticks(1),[[0,2],[1.5,1]]);
  assert.deepEqual(ticks(1,"eighth"),[[0,2],[.5,0],[1,0],[1.5,1],[2,0],[2.5,0]]);
  assert.deepEqual(ticks(2),[[0,2],[1.5,1],[3,1],[4.5,1]]);
  assert.deepEqual(ticks(3),[[0,2],[1,1],[2,1],[3,1]]);
  assert.deepEqual(ticks(4).map(t=>t[1]),[2,0,0,0,0,0,0,0,0]);
  assert.deepEqual(ticks(5),[[0,2],[2,1]]);
  assert.deepEqual(ticks(6),[[0,2],[1,0],[2,1],[3,0]]);
  assert.deepEqual(ticks(6,"off"),[]);
  const pickup=score(measure("4/4",1,'implicit="yes" number="0"')+measure("",8));
  assert.deepEqual(metronomeTicks(pickup,0,"main"),[]);
  assert.deepEqual(metronomeTicks(pickup,0,"eighth").map(t=>[t.offset,t.accent]),[[0,0]]);
  assert.deepEqual(metronomeTicks(score(measure("",8)),0,"main"),[]);
  assert.deepEqual(metronomeTicks(score(measure("3/4",6),measure("6/8",6)),0,"main"),[]);
});

test("written dotted tempo is converted once and explicit sound tempo wins", () => {
  const mark = '<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute></metronome></direction-type></direction>';
  const xml = measure("6/8",6).replace("<note>",mark+"<note>");
  assert.equal(score(xml).referenceTempoBpm,90);
  assert.equal(score(xml.replace("</direction>",'<sound tempo="80"/></direction>')).referenceTempoBpm,80);
  assert.equal(score(xml.replace("<direction>",'<sound tempo="78"/><direction>')).referenceTempoBpm,78);
  assert.equal(score(xml.replace("60</per-minute>","60-70</per-minute>")).referenceTempoBpm,120);
});

test("a shared signature drives count-in and clicks across aligned accompaniment bars", async () => {
  const { metronomeTicks } = await import("../src/playback/musicXmlMeter.js");
  const lead = measure("4/4",8) + measure("",8) + measure("9/8",9) + measure("",9);
  const backing = measure("",8).repeat(2) + measure("",9).repeat(2);
  for (const s of [score(lead,backing), score(backing,lead)]) {
    assert.equal(plan(s,2,120).meter,"4/4");
    assert.equal(plan(s,2,120).seconds,4);
    assert.equal(plan(s,2,120,2).meter,"9/8");
    assert.equal(plan(s,2,120,2).seconds,4.5);
    assert.deepEqual(s.measures.map(m => metronomeTicks(s,m.index,"main").length),[4,4,9,9]);
    assert.deepEqual(s.measures.map(m => metronomeTicks(s,m.index,"eighth").length),[8,8,9,9]);
  }
  const grouped = score(measure("2+2+2+3/8",9), measure("",9));
  assert.deepEqual(metronomeTicks(grouped,0,"main").map(t => t.offset),[0,1,2,3]);
});

test("missing signatures never override explicit conflicts, unsupported time or uneven parts", () => {
  const lead = measure("4/4",8);
  const silent = measure("",8);
  const invalid = lead.replace("<time>",'<time number="1">');
  for (const backing of [invalid,measure("2/2",8),measure("",6)]) {
    assert.equal(plan(score(lead,backing)).neutral,true);
  }
  const s = score(lead.repeat(4), invalid + silent + lead + silent);
  assert.deepEqual([0,1,2,3].map(i => plan(s,1,120,i).neutral),[true,true,false,false]);
  assert.equal(plan(score(lead.repeat(2),silent),1,120,1).neutral,true);
  assert.equal(plan(score(silent,silent)).neutral,true);
  assert.equal(plan(score(lead + measure("2/2",8),lead + silent),1,120,1).neutral,true);
});

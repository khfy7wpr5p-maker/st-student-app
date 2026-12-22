import test from "node:test";
import assert from "node:assert/strict";
import { createCountInPresentation } from "../src/ui/countInPresentation.js";

test("count-in stays usable without storage and announces bars, not every click", () => {
  const nodes = { "[data-count-bars]": {}, "[data-count-number]": {}, "[data-count-status]": {} };
  const ui = createCountInPresentation({querySelector: selector => nodes[selector]});
  assert.equal(ui.countInBars(),2);
  ui.select("off");
  assert.equal(ui.countInBars(),0);
  ui.select("8");
  assert.equal(ui.countInBars(),0);
  ui.select("1");
  ui.onCountIn({bar:1,bars:1,beat:1});
  assert.equal(nodes["[data-count-bars]"].hidden,true);
  const message = nodes["[data-count-status]"].textContent;
  ui.onCountIn({bar:1,bars:1,beat:2});
  assert.equal(nodes["[data-count-status]"].textContent,message);
  assert.equal(nodes["[data-count-number]"].textContent,"2");
  ui.onCountIn(null);
  assert.equal(nodes["[data-count-bars]"].hidden,false);
});

test("metronome preferences are independent, valid and resilient to blocked storage",()=>{
  const nodes={"[data-count-bars]":{}, "[data-count-number]":{}, "[data-count-status]":{},
    "[data-metronome]":{}, "[data-meter-message]":{}};
  const root={querySelector:key=>nodes[key]};
  const calls=[],port={setMetronome:mode=>calls.push(mode)};
  const ui=createCountInPresentation(root);
  ui.synchronize({},port);
  ui.selectMetronome("main",port);
  ui.selectMetronome("bad",port);
  ui.onMeter(false);
  assert.equal(nodes["[data-meter-message]"].hidden,false);
  ui.onMeter(true);
  assert.equal(nodes["[data-meter-message]"].hidden,true);
  assert.equal(ui.countInBars(),2);
  assert.equal(nodes["[data-metronome]"].value,"main");
  assert.deepEqual(calls,["off","main"]);
});

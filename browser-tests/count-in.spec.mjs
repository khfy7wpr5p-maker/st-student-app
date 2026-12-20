import test from "node:test";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startRepositoryStaticServer } from "./support/static-server.mjs";

test("student can prepare, cancel and enter on the downbeat at mobile width", { timeout: 45000 }, async () => {
  const server = await startRepositoryStaticServer();
  let browser;
  try {
    const driver = process.env.ST_BROWSER === "webkit" ? webkit : chromium;
    browser = await driver.launch({ executablePath: process.env.ST_BROWSER_EXECUTABLE_PATH || undefined });
    const page = await browser.newPage({ viewport: {width: 360, height: 740} });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      window.proof = {ticks: [], notes: []};
      const queued = new WeakMap();
      const stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.stop = function(...args) {
        const result = stop.apply(this,args);
        const note = queued.get(this);
        if (note) note.stop = args[0] ?? this.context.currentTime;
        return result;
      };
      for (const [type,key] of [[OscillatorNode,"ticks"], [AudioBufferSourceNode,"notes"]]) {
        const start = type.prototype.start;
        type.prototype.start = function(...args) {
          const result = start.apply(this,args);
          if (key === "notes") {
            const note = {start: args[0], stop: null};
            queued.set(this, note);
            window.proof.notes.push(note);
            window.audioClock = this.context;
          } else {
            window.proof.ticks.push(args[0]);
          }
          return result;
        };
      }
    });
    await page.route("**/src/ui/main.js", route => route.fulfill({
      contentType:"application/javascript",
      body:'import "/browser-tests/support/student-app-e2e-bootstrap.mjs";',
    }));
    await page.goto(server.baseUrl + "/index.html");
    await page.locator("[data-sign-in-email]").fill("student-a@ses13.test");
    await page.locator("[data-sign-in-password]").fill("ses13-password");
    const button = name => page.getByRole("button",{name,exact:true});
    await button("Giriş Yap").click();
    await button("Benim Çalışmalarım").click();
    await page.locator('[data-action="open-piece"]').filter({hasText:"SES-13 Öğrenci A Etüdü"}).click();
    const bars = page.getByLabel("Hazırlık sayımı");
    assert.equal(await bars.inputValue(),"2");
    assert.match(await page.locator("[data-count-status]").textContent(),/4\/4 · 8 sn/);
    await bars.selectOption("1");
    const box = await bars.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 360 && box.y + box.height <= 741);
    await button("Dinle").click();
    await button("Hazırlığı iptal et").click();
    const cancelled = await page.evaluate(() => proof.notes);
    assert.ok(cancelled.length > 0);
    assert.ok(cancelled.every(note => note.stop !== null && note.stop < note.start));
    await page.evaluate(() => { proof.ticks.length = proof.notes.length = 0; });
    await button("Dinle").click();
    await page.waitForFunction(() => proof.notes.length && audioClock.currentTime >= proof.notes[0].start);
    await bars.waitFor({state:"visible"});
    const {ticks,notes}=await page.evaluate(()=>proof);
    assert.equal(ticks.length,4);
    assert.ok(Math.abs(notes[0].start - ticks[0] - 4) < .01);
    assert.ok(notes[0].stop === null || notes[0].stop > notes[0].start);
    await button("Duraklat").click();
    await bars.selectOption("off");
    assert.equal(await page.evaluate(()=>localStorage.getItem("st.practice.count-in.v1")),"0");
    await page.evaluate(() => { proof.notes.length = 0; });
    await button("Baştan").click();
    await page.waitForFunction(() => proof.notes.length > 0);
    assert.equal(await page.evaluate(()=>proof.ticks.length),4);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await server.close();
  }
});

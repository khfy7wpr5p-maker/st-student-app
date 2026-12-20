import test from "node:test";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startRepositoryStaticServer } from "./support/static-server.mjs";

test("mobile recovery keeps the original assignment and never sends a password or invitation", {timeout:45000}, async () => {
  const server = await startRepositoryStaticServer();
  let browser;
  try {
    browser = await (process.env.ST_BROWSER === "webkit" ? webkit : chromium).launch({
      executablePath: process.env.ST_BROWSER_EXECUTABLE_PATH || undefined,
    });
    const page = await browser.newPage({viewport:{width:360,height:740}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const {readFile} = await import("node:fs/promises");
    const boot = await readFile(new URL("./support/student-app-e2e-bootstrap.mjs", import.meta.url), "utf8");
    await page.route("**/src/ui/main.js", r => r.fulfill({
      contentType:"application/javascript",
      body:'import "/browser-tests/support/student-app-e2e-bootstrap.mjs";',
    }));
    await page.route("**/student-app-e2e-bootstrap.mjs", r => r.fulfill({
      contentType:"application/javascript",
      body:boot.replace("mountStudentApp({", `
        window.resetCalls = [];
        mountStudentApp({
          async requestAccountRecovery(...args) {
            window.resetCalls.push(args);
            if (window.resetCalls.length === 1) {
              return new Promise(resolve => { window.respond = resolve; });
            }
            return "requested";
          },`),
    }));
    await page.goto(server.baseUrl+"/index.html");
    const button = name => page.getByRole("button",{name,exact:true});
    const email = page.locator("[data-sign-in-email]");
    await page.getByText("Şifremi unuttum",{exact:true}).click();
    await button("Yenileme bağlantısı gönder").click();
    assert.equal(await page.evaluate(() => resetCalls.length),0);
    await email.fill("student-a@ses13.test");
    await page.locator("[data-sign-in-password]").fill("must-not-leave");
    await button("Yenileme bağlantısı gönder").click();
    await page.getByText("Bağlantı isteniyor…").waitFor();
    const setOnline = online => page.evaluate(value => {
      Object.defineProperty(navigator, "onLine", {value, configurable:true});
      window.dispatchEvent(new Event(value ? "online" : "offline"));
    }, online);
    await setOnline(false);
    await page.locator(".app-status").filter({hasText:"Çevrimdışı"}).waitFor();
    await page.evaluate(() => window.respond("offline"));
    assert.equal(await email.inputValue(), "student-a@ses13.test");
    await page.getByText(/İnternet bağlantını kontrol/).waitFor();
    await button("Yenileme bağlantısı gönder").click();
    assert.equal(await page.evaluate(() => resetCalls.length), 1);
    await setOnline(true);
    await page.locator(".app-status").filter({hasText:"Çevrimiçi"}).waitFor();
    await button("Yenileme bağlantısı gönder").click();
    await page.getByText(/Bu e-posta adresi kayıtlıysa/).waitFor();
    assert.deepEqual(await page.evaluate(() => resetCalls),[["student-a@ses13.test"],["student-a@ses13.test"]]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    await page.locator("[data-sign-in-password]").fill("ses13-password");
    await button("Giriş Yap").click();
    await button("Benim Çalışmalarım").click();
    await page.locator('[data-action="open-piece"]').filter({hasText:"SES-13 Öğrenci A Etüdü"}).click();
    await button("Dinle").waitFor();
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test("production entry handles a stale invite and a valid SIGN_IN invite with a stub Firebase SDK", {timeout:45000}, async () => {
  const server = await startRepositoryStaticServer();
  let browser;
  try {
    browser = await (process.env.ST_BROWSER === "webkit" ? webkit : chromium).launch({
      executablePath: process.env.ST_BROWSER_EXECUTABLE_PATH || undefined,
    });
    const page = await browser.newPage({viewport:{width:320,height:680}, serviceWorkers:"block"});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      window.__ST_STUDENT_APP_CONFIG__ = { accountServiceApiBaseUrl: location.origin };
      window.sent = [];
    });
    await page.route("https://www.gstatic.com/firebasejs/**", route => route.fulfill({
      contentType:"application/javascript", headers:{"access-control-allow-origin":"*"},
      body:`
        const empty = () => ({});
        export { empty as initializeApp, empty as getAuth, empty as getIdToken,
          empty as createUserWithEmailAndPassword, empty as setPersistence,
          empty as signInWithEmailAndPassword, empty as signOut,
          empty as browserLocalPersistence, empty as collection, empty as doc,
          empty as getDoc, empty as getDocs, empty as getFirestore, empty as getDatabase,
          empty as onDisconnect, empty as onValue, empty as ref, empty as remove,
          empty as serverTimestamp, empty as set };
        export function onAuthStateChanged(auth, notify) { queueMicrotask(() => notify(null)); return () => {}; }
        export async function sendPasswordResetEmail(auth, ...args) { window.sent.push(args); }
      `,
    }));
    const hits = [];
    await page.route(server.baseUrl + "/", r => r.fulfill({path:"index.html", contentType:"text/html"}));
    await page.route("**/api/student-accounts/v1/**", async route => {
      hits.push(route.request().url().split("/").pop());
      if (route.request().postDataJSON().inviteToken === "old") {
        return route.fulfill({status:404,json:{error:"NOT_FOUND"}});
      }
      return route.fulfill({json:{accountMode:"SIGN_IN",email:"student@example.test"}});
    });
    const reset = page.getByText("Şifremi unuttum", {exact:true});
    const send = page.getByRole("button",{name:"Yenileme bağlantısı gönder"});
    await page.goto(server.baseUrl+"/index.html#/invite/old");
    await page.getByRole("link",{name:"Giriş ekranına dön"}).click();
    await reset.click();
    await page.locator("[data-sign-in-email]").fill("student@example.test");
    await send.click();
    await page.getByText(/Bu e-posta adresi kayıtlıysa/).waitFor();
    await send.click();
    await page.getByText(/Biraz bekle/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent), [["student@example.test"]]);
    await page.goto(server.baseUrl+"/index.html#/invite/valid");
    await reset.click();
    assert.equal(new URL(page.url()).hash,"");
    await send.click();
    await page.getByText(/Bu e-posta adresi kayıtlıysa/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent), [["student@example.test"]]);
    assert.deepEqual(hits,["resolve","resolve"]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await server.close();
  }
});

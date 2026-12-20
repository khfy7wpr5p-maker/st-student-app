import test from "node:test";
import assert from "node:assert/strict";
import { createFirebaseAuthAdapter } from "../src/providers/firebase/firebaseAuthAdapter.js";
import { renderInviteActivation, renderInviteUnavailable } from "../src/ui/mountInviteActivation.js";
import { renderStudentApp } from "../src/ui/renderStudentApp.js";
import { STUDENT_APP_SCREENS } from "../src/ui/studentAppController.js";

function adapter(sendPasswordResetEmail, now = Date.now) {
  const auth = { currentUser: null };
  const sdk = { setPersistence() {}, onAuthStateChanged() {}, sendPasswordResetEmail };
  return { auth, api: createFirebaseAuthAdapter({ auth, sdk, now }) };
}

test("recovery only sends a trimmed address and preserves the session", async () => {
  const calls = [];
  const { auth, api } = adapter(async (...args) => calls.push(args));
  await assert.rejects(api.requestAccountRecovery("  "));
  await assert.rejects(api.requestAccountRecovery("invalid"));
  assert.equal(await api.requestAccountRecovery(" a@example.test "), "requested");
  assert.deepEqual(calls, [[auth, "a@example.test"]]);
  assert.equal(auth.currentUser, null);
});

test("unknown or disabled accounts get the same response as a registered account", async () => {
  for (const code of ["auth/user-not-found", "auth/user-disabled", "auth/invalid-credential"]) {
    const { api } = adapter(async () => { throw {code, message:"private"}; });
    assert.equal(await api.requestAccountRecovery("ada@example.test"), "requested");
    assert.equal(await api.requestAccountRecovery("ada@example.test"), "wait");
  }
});

test("overlapping requests and rapid resends are blocked, then a retry is possible", async () => {
  let time = 0, count = 0, release;
  const { api } = adapter(async () => {
    if (++count === 1) await new Promise(resolve => { release = resolve; });
  }, () => time);
  const first = api.requestAccountRecovery("a@example.test");
  time += 70000;
  assert.equal(await api.requestAccountRecovery("a@example.test"), "wait");
  release();
  await first;
  assert.equal(await api.requestAccountRecovery("a@example.test"), "wait");
  time += 60000;
  assert.equal(await api.requestAccountRecovery("a@example.test"), "requested");
  assert.equal(count, 2);
});

test("failed network calls can retry and never expose provider details", async () => {
  let calls = 0;
  const { api } = adapter(async () => {
    if (++calls === 1) throw { code:"auth/network-request-failed", message:"private" };
  });
  assert.equal(await api.requestAccountRecovery("a@example.test"), "offline");
  assert.equal(await api.requestAccountRecovery("a@example.test"), "requested");
  for (const [code, expected] of [["auth/too-many-requests","wait"],["auth/internal-error","unavailable"]]) {
    const other = adapter(async () => { throw {code, message:"private"}; });
    assert.equal(await other.api.requestAccountRecovery("a@example.test"), expected);
  }
});

test("recovery appears on login and existing accounts, never on account creation or activation retry", () => {
  const signIn = renderStudentApp({screen: STUDENT_APP_SCREENS.SIGN_IN}, {recoveryAvailable:true});
  assert.match(signIn, /Şifremi unuttum/);
  assert.match(signIn, /Davet bağlantım çalışmıyor/);
  for (const accountMode of ["SIGN_IN", "CREATE"]) {
    const html = renderInviteActivation({phase:"READY", accountMode, email:"a@example.test"}, {recoveryAvailable:true});
    assert.equal(html.includes("Şifremi unuttum"), accountMode === "SIGN_IN");
  }
  assert.doesNotMatch(renderInviteActivation({phase:"AUTHENTICATED_PENDING_ACTIVATION"}, {recoveryAvailable:true}), /Şifremi unuttum/);
});

test("old links offer ordinary sign-in while temporary failures can retry resolution", () => {
  const expired = renderInviteUnavailable({invalid:true});
  assert.match(expired, /Giriş ekranına dön/);
  assert.doesNotMatch(expired, /Davet servisi|retry-invitation/);
  assert.match(renderInviteUnavailable({retry:true}), /retry-invitation/);
});

test("recovery from an invitation uses the resolved address, never activates, and retries transient errors", async () => {
  const { mountInviteActivation } = await import("../src/ui/mountInviteActivation.js");
  let attempts = 0, click;
  const calls = [], message = {}, field = {value:"edited@example.test"};
  const root = {
    addEventListener(_, handler) { click = handler; },
    contains: () => true,
    querySelector: selector => selector === "[data-reset-status]" ? message : field,
  };
  const press = action => click({target:{closest:() => ({dataset:{action}})}});
  const mounted = mountInviteActivation({
    root,
    flow:{
      async resolve() {
        if (++attempts === 1) throw {code:"SERVICE_UNAVAILABLE"};
      },
      getState: () => ({phase:"READY",accountMode:"SIGN_IN",email:"invited@example.test"}),
      activate: () => assert.fail("reset must not accept an invitation"),
    },
    requestAccountRecovery: async (...args) => { calls.push(args); return "requested"; },
  });
  await mounted.start();
  assert.match(root.innerHTML,/retry-invitation/);
  await press("retry-invitation");
  assert.equal(attempts,2);
  await press("reset-password");
  assert.deepEqual(calls,[["invited@example.test"]]);
  assert.match(message.textContent,/kayıtlıysa/);
});

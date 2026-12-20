const messages = Object.freeze({
  requested: "Bu e-posta adresi kayıtlıysa şifre yenileme bağlantısı gönderilir. Gelen kutunu ve spam klasörünü kontrol et.",
  wait: "Biraz bekle. Yeni bağlantı istemeden önce gelen kutunu kontrol et.",
  offline: "İnternet bağlantını kontrol edip tekrar dene.",
  unavailable: "İstek tamamlanamadı. Lütfen daha sonra tekrar dene.",
});

export function recoveryMarkup({ invited = false } = {}) {
  return `
    <details class="student-access-help">
      <summary>Şifremi unuttum</summary>
      <p>${invited
        ? "Davet edilen adrese bağlantı iste. Şifreni yeniledikten sonra bu ekrana dönüp daveti kabul et."
        : "Yukarıya hesabının e-posta adresini yaz. Şifreni e-postadaki bağlantıdan yenileyip buraya dön."}</p>
      <button type="button" data-action="reset-password">Yenileme bağlantısı gönder</button>
      <p data-reset-status role="status" aria-live="polite" aria-atomic="true"></p>
    </details>
  `;
}

export async function requestRecovery(root, button, send, invitedEmail) {
  const message = root.querySelector("[data-reset-status]");
  if (!message || button.disabled || typeof send !== "function") return;
  const field = root.querySelector("[data-sign-in-email]");
  const email = (invitedEmail ?? field?.value ?? "").trim();
  if (!email || email.length > 320 || (!invitedEmail && field.validity?.valid === false)) {
    message.textContent = "Yukarıya geçerli bir e-posta adresi yaz.";
    field?.focus?.();
    return;
  }
  if (globalThis.navigator?.onLine === false) {
    message.textContent = messages.offline;
    return;
  }

  button.disabled = true;
  message.textContent = "Bağlantı isteniyor…";
  try {
    const result = await send(email);
    message.textContent = messages[result] ?? messages.unavailable;
  } catch {
    message.textContent = messages.unavailable;
  } finally {
    button.disabled = false;
  }
}

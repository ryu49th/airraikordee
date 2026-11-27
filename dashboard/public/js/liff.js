const SDK_URL = "https://static.line-scdn.net/liff/edge/2/sdk.js";

export function inLine() {
  return /\bLine\//i.test(navigator.userAgent) || new URLSearchParams(location.search).has("liff.state");
}

function loadSdk() {
  if (window.liff) return Promise.resolve(window.liff);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.onload = () => resolve(window.liff);
    s.onerror = () => reject(new Error("โหลด LINE SDK ไม่ได้"));
    document.head.appendChild(s);
  });
}

export async function liffToken(cfg, { liff, fetchFn = fetch } = {}) {
  liff = liff || (await loadSdk());
  await liff.init({ liffId: cfg.id });
  if (!liff.isLoggedIn()) { liff.login(); return null; }
  const idToken = liff.getIDToken();
  if (!idToken) throw new Error("ไม่ได้รับ ID token จาก LINE");
  const r = await fetchFn(cfg.loginUrl, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }),
  });
  if (r.status === 403) throw new Error("LINE นี้ยังไม่ได้เชื่อมกับบัญชี เข้าสู่ระบบด้วยอีเมล แล้วไปที่ ตั้งค่า > LINE");
  if (!r.ok) throw new Error("เข้าสู่ระบบด้วย LINE ไม่ได้ (" + r.status + ")");
  return r.json();
}

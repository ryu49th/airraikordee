const { HttpsError } = require("firebase-functions/v2/https");

const DEVICE_EMAIL = /^device-.*@devices\.airraikordee\.example$/;
const CUTOFF = "session_cutoff";

// Custom-token sessions without line_sub (minted before it existed) for these uids and issued before ts stop working; database.rules.json checks the same value.
// The LINE user's own line: account stays theirs after an unlink, so it is never cut off.
function cutoffUpdates(lineUserId, uids, ts) {
  const cut = uids.filter((uid) => uid && uid !== "line:" + lineUserId);
  return Object.fromEntries([...new Set(cut)].map((uid) => [`${CUTOFF}/${uid}`, ts]));
}

async function userUid(root, request) {
  const auth = request.auth;
  if (!auth?.uid) throw new HttpsError("unauthenticated", "กรุณาเข้าสู่ระบบ");
  const token = auth.token || {};
  const provider = token.firebase?.sign_in_provider;
  if (typeof token.email === "string" && DEVICE_EMAIL.test(token.email)) {
    throw new HttpsError("permission-denied", "บัญชีนี้ใช้ไม่ได้", { reason: "device_account" });
  }
  if (provider === "password" && token.email_verified !== true) {
    throw new HttpsError("permission-denied", "ยังไม่ยืนยันอีเมล", { reason: "email_unverified" });
  }
  if (token.line_sub != null) {
    const ok = typeof token.line_sub === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(token.line_sub) &&
      (auth.uid === "line:" + token.line_sub || (await root.child(`lineLinks/${token.line_sub}/uid`).get()).val() === auth.uid);
    if (!ok) throw new HttpsError("unauthenticated", "กรุณาเข้าสู่ระบบใหม่");
  }
  if (provider === "custom" && token.line_sub == null) {
    const cutoff = (await root.child(`${CUTOFF}/${auth.uid}`).get()).val();
    if (cutoff != null && !(token.auth_time > cutoff)) throw new HttpsError("unauthenticated", "กรุณาเข้าสู่ระบบใหม่");
  }
  return auth.uid;
}

module.exports = { cutoffUpdates, userUid };

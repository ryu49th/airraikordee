"use strict";

// only LINE's own image host is trusted: the URL ends up in other members' browsers
const PHOTO_HOSTS = ["profile.line-scdn.net"];

function lineProfile({ name, picture } = {}) {
  const out = {};
  if (typeof name === "string" && name.trim()) out.displayName = name.trim().slice(0, 60);
  if (typeof picture === "string" && picture.length <= 1000) {
    try {
      const u = new URL(picture);
      if (u.protocol === "https:" && !u.username && !u.password && PHOTO_HOSTS.includes(u.hostname)) out.photoURL = u.href;
    } catch { /* not a URL */ }
  }
  return out;
}

async function applyLineProfile(auth, uid, payload) {
  const p = lineProfile(payload);
  if (Object.keys(p).length) await auth.updateUser(uid, p);
}

async function clearLineProfile(auth, uid) {
  await auth.updateUser(uid, { displayName: null, photoURL: null });
}

module.exports = { lineProfile, applyLineProfile, clearLineProfile };

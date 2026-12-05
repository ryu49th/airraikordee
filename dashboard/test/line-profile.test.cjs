const test = require("node:test");
const assert = require("node:assert/strict");
const { lineProfile, applyLineProfile, clearLineProfile } = require("../functions/line-profile");

const PIC = "https://profile.line-scdn.net/abc123";
const mockAuth = () => { const calls = []; return { calls, updateUser: async (uid, p) => { calls.push([uid, p]); } }; };

test("takes the LINE name and an https picture from LINE's image host", () => {
  assert.deepEqual(lineProfile({ name: " Mai ", picture: PIC }), { displayName: "Mai", photoURL: PIC });
});

test("rejects other hosts, plain http, credentials and non-URLs", () => {
  for (const picture of ["http://profile.line-scdn.net/a", "https://evil.example/a.png", "https://profile.line-scdn.net.evil.example/a", "https://u:p@profile.line-scdn.net/a", "javascript:alert(1)", "nope", 5, undefined]) {
    assert.deepEqual(lineProfile({ name: "Mai", picture }), { displayName: "Mai" });
  }
});

test("ignores an empty name and truncates a long one", () => {
  assert.deepEqual(lineProfile({ name: "  ", picture: PIC }), { photoURL: PIC });
  assert.equal(lineProfile({ name: "x".repeat(100) }).displayName.length, 60);
});

test("every login updates the account, linked email accounts included", async () => {
  const auth = mockAuth();
  await applyLineProfile(auth, "email-uid", { name: "Mai", picture: PIC });
  await applyLineProfile(auth, "email-uid", { name: "Mai2", picture: PIC });
  assert.equal(auth.calls.length, 2);
  assert.deepEqual(auth.calls[1], ["email-uid", { displayName: "Mai2", photoURL: PIC }]);
});

test("nothing usable means no update call", async () => {
  const auth = mockAuth();
  await applyLineProfile(auth, "u", {});
  assert.equal(auth.calls.length, 0);
});

test("unlinking clears name and picture", async () => {
  const auth = mockAuth();
  await clearLineProfile(auth, "u");
  assert.deepEqual(auth.calls, [["u", { displayName: null, photoURL: null }]]);
});

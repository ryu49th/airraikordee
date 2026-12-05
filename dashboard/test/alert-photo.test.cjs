const assert = require("node:assert/strict");
const test = require("node:test");
const { alertPhotoUrl } = require("../functions/alert-photo");
const { flexAlert } = require("../functions/line");

const deviceId = "airraikordee #1";
const alert = { ts: 1700000012, type: "pm_high", level: "warn", title: "ฝุ่นสูง" };
const appUri = "https://liff.line.me/123-abc";
const missing = Object.assign(new Error("not found"), { code: 404 });

function bucketStub(getMetadata) {
  return () => ({
    name: "test.firebasestorage.app",
    file(name) {
      assert.equal(name, "alert_photos/airraikordee #1/1700000012-pm_high.jpg");
      return { getMetadata };
    },
  });
}

test("a late photo uses the default bucket's token URL as a 4:3 Flex hero", async () => {
  let calls = 0;
  const bucketFor = bucketStub(async () => {
    if (++calls === 1) throw missing;
    return [{ metadata: { firebaseStorageDownloadTokens: "first+token,second" } }];
  });
  const photoUrl = await alertPhotoUrl(bucketFor, deviceId, alert, { timeoutMs: 1000, pollMs: 1 });
  assert.equal(calls, 2);
  assert.equal(photoUrl, "https://firebasestorage.googleapis.com/v0/b/test.firebasestorage.app/o/alert_photos%2Fairraikordee%20%231%2F1700000012-pm_high.jpg?alt=media&token=first%2Btoken");
  assert.deepEqual(flexAlert(alert, appUri, { photoUrl }).contents.hero, {
    type: "image", url: photoUrl, size: "full", aspectRatio: "4:3", aspectMode: "cover",
  });
});

test("a missing photo, missing token, and Storage errors keep the alert text-only", async () => {
  const options = { timeoutMs: 15, pollMs: 1 };
  const sources = [
    bucketStub(async () => { throw missing; }),
    bucketStub(async () => [{}]),
    bucketStub(async () => { throw Object.assign(new Error(), { code: 403 }); }),
    () => { throw new Error("default bucket unavailable"); },
    bucketStub(() => new Promise(() => {})),
  ];
  for (const source of sources) {
    const photoUrl = await alertPhotoUrl(source, deviceId, alert, options);
    assert.equal(photoUrl, null);
    assert.deepEqual(flexAlert(alert, appUri, { photoUrl }), flexAlert(alert, appUri));
  }
  assert.equal(flexAlert(alert, appUri, { photoUrl: "http://example.com/photo.jpg" }).contents.hero, undefined);
});

test("alerts without a usable timestamp and type skip Storage", async () => {
  let calls = 0;
  const bucketFor = () => { calls++; };
  assert.equal(await alertPhotoUrl(bucketFor, deviceId, { ts: alert.ts }), null);
  assert.equal(await alertPhotoUrl(bucketFor, deviceId, { type: alert.type }), null);
  assert.equal(await alertPhotoUrl(bucketFor, deviceId, { ...alert, type: "../private" }), null);
  assert.equal(calls, 0);
});

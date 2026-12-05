import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { deleteObject, getDownloadURL, getMetadata, listAll, ref, uploadBytes } from "firebase/storage";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const DEV = "airraikordee-01";
const path = `alert_photos/${DEV}/123-pm_high.jpg`;
const bytes = new Uint8Array([255, 216, 255, 217]);
const jpeg = { contentType: "image/jpeg" };

test("alert photo lifecycle expires only the expected prefix after one day", () => {
  const config = JSON.parse(readFileSync(new URL("../storage.lifecycle.json", import.meta.url)));
  assert.deepEqual(config.rule, [{ action: { type: "Delete" }, condition: { age: 1, matchesPrefix: ["alert_photos/"] } }]);
});

test("alert photo Storage rules", { skip: !process.env.FIREBASE_STORAGE_EMULATOR_HOST }, async (t) => {
  const env = await initializeTestEnvironment({
    projectId: "demo-ab",
    storage: { rules: readFileSync(new URL("../storage.rules", import.meta.url), "utf8") },
  });
  t.after(() => env.cleanup());
  const device = env.authenticatedContext("device", { email: `device-${DEV}@devices.airraikordee.example` }).storage();
  const other = env.authenticatedContext("device2", { email: "device-other@devices.airraikordee.example" }).storage();
  const person = env.authenticatedContext("person", { email: "person@example.com" }).storage();
  const anonymous = env.unauthenticatedContext().storage();

  await t.test("matching device may upload and update an under-limit JPEG", async () => {
    const object = ref(device, path);
    await assertSucceeds(uploadBytes(object, bytes, jpeg));
    await assertSucceeds(uploadBytes(object, new Uint8Array(1024 * 1024 - 1), jpeg));
  });

  await t.test("other callers, other paths, non-JPEGs and the size boundary are denied", async () => {
    for (const who of [other, person, anonymous]) await assertFails(uploadBytes(ref(who, path), bytes, jpeg));
    await assertFails(uploadBytes(ref(device, "other/" + DEV + "/photo.jpg"), bytes, jpeg));
    await assertFails(uploadBytes(ref(device, `alert_photos/${DEV}/subdir/photo.jpg`), bytes, jpeg));
    await assertFails(uploadBytes(ref(device, path), bytes, { contentType: "image/png" }));
    await assertFails(uploadBytes(ref(device, path), new Uint8Array(1024 * 1024), jpeg));
  });

  await t.test("clients cannot read, list or delete, and the token link serves the object", async () => {
    for (const who of [device, other, person, anonymous]) {
      await assertFails(getMetadata(ref(who, path)));
      await assertFails(listAll(ref(who, `alert_photos/${DEV}`)));
      await assertFails(deleteObject(ref(who, path)));
    }
    await env.withSecurityRulesDisabled(async (context) => {
      const url = await getDownloadURL(ref(context.storage(), path));
      const response = await fetch(url);
      assert.equal(response.status, 200);
      assert.equal((await response.arrayBuffer()).byteLength, 1024 * 1024 - 1);
    });
  });
});

const assert = require("node:assert/strict");
const test = require("node:test");
const { isExpiredAlertPhoto, deleteExpiredAlertPhotos } = require("../functions/alert-photo-cleanup");

const now = Date.parse("2026-12-05T12:00:00.000Z");
const old = "2026-12-04T11:59:59.999Z";
const cutoff = "2026-12-04T12:00:00.000Z";
const young = "2026-12-04T12:00:00.001Z";
const prefix = "alert_photos/";
const generation = "17649359999990001";

function photo(name, timeCreated, deleted) {
  return {
    name,
    metadata: { timeCreated, generation },
    async delete(options) {
      assert.deepEqual(options, { ifGenerationMatch: generation });
      deleted.push(name);
    },
  };
}

test("expiration requires a valid creation timestamp strictly older than 24 hours", () => {
  assert.equal(isExpiredAlertPhoto(old, now), true);
  for (const timeCreated of [cutoff, young, undefined, null, "", "invalid", 0]) {
    assert.equal(isExpiredAlertPhoto(timeCreated, now), false);
  }
});

test("cleanup skips other prefixes even if the listing includes them", async () => {
  const deleted = [];
  const names = [
    "other/alert_photos/unit/old.jpg",
    "alert_photos_backup/unit/old.jpg",
    "alert_photos",
    "alert_photos/unit/old.jpg",
  ];
  const bucket = {
    async getFiles(options) {
      assert.equal(options.prefix, prefix);
      assert.equal(options.autoPaginate, false);
      return [names.map((name) => photo(name, old, deleted))];
    },
  };
  assert.deepEqual(await deleteExpiredAlertPhotos(bucket, now), { scanned: 4, deleted: 1, failed: 0 });
  assert.deepEqual(deleted, [names[3]]);
});

test("cleanup uses creation time and requires a generation for conditional deletion", async () => {
  const deleted = [];
  const files = [young, cutoff, undefined, "invalid"].map((timeCreated, index) =>
    photo(`${prefix}unit/${index}.jpg`, timeCreated, deleted)
  );
  const missingGeneration = photo(`${prefix}unit/no-generation.jpg`, old, deleted);
  delete missingGeneration.metadata.generation;
  const bucket = { async getFiles() { return [[...files, missingGeneration]]; } };
  assert.deepEqual(await deleteExpiredAlertPhotos(bucket, now), { scanned: 5, deleted: 0, failed: 0 });
  assert.deepEqual(deleted, []);
});

test("cleanup follows page tokens, limits concurrency, and caps delete attempts", async () => {
  let listed = 0;
  let active = 0;
  let highestConcurrency = 0;
  const bucket = {
    async getFiles({ autoPaginate, maxResults, pageToken, prefix: requestedPrefix }) {
      assert.equal(autoPaginate, false);
      assert.equal(requestedPrefix, prefix);
      assert.equal(pageToken, listed === 0 ? undefined : String(listed));
      assert.ok(maxResults > 0 && maxResults <= 20);
      listed += maxResults;
      const files = Array.from({ length: maxResults }, (_, index) => ({
        name: `${prefix}unit/${listed - maxResults + index}.jpg`,
        metadata: { timeCreated: old, generation },
        async delete() {
          active++;
          highestConcurrency = Math.max(highestConcurrency, active);
          await Promise.resolve();
          active--;
          throw Object.assign(new Error("delete failed"), { code: 403 });
        },
      }));
      return [files, { pageToken: String(listed) }];
    },
  };
  assert.deepEqual(await deleteExpiredAlertPhotos(bucket, now), { scanned: 500, deleted: 0, failed: 500 });
  assert.equal(highestConcurrency, 20);
});

test("cleanup tolerates a concurrent delete or replacement and counts other failures", async () => {
  const deleted = [];
  const files = [404, 412, 403].map((code) => ({
    name: `${prefix}unit/${code}.jpg`,
    metadata: { timeCreated: old, generation },
    async delete() { throw Object.assign(new Error("delete failed"), { code }); },
  }));
  files.push(photo(`${prefix}unit/old.jpg`, old, deleted));
  const bucket = { async getFiles() { return [files]; } };
  assert.deepEqual(await deleteExpiredAlertPhotos(bucket, now), { scanned: 4, deleted: 1, failed: 1 });
  assert.deepEqual(deleted, [`${prefix}unit/old.jpg`]);
});

test("cleanup retains completed counts if a later listing fails", async () => {
  const deleted = [];
  const bucket = {
    async getFiles({ pageToken }) {
      if (pageToken) throw new Error("listing failed");
      return [[photo(`${prefix}unit/old.jpg`, old, deleted)], { pageToken: "next" }];
    },
  };
  assert.deepEqual(await deleteExpiredAlertPhotos(bucket, now), { scanned: 1, deleted: 1, failed: 1 });
});

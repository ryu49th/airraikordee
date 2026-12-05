const PREFIX = "alert_photos/";
const RETENTION_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 20;
const MAX_DELETE_ATTEMPTS = 500;

function isExpiredAlertPhoto(timeCreated, now) {
  if (typeof timeCreated !== "string") return false;
  const created = Date.parse(timeCreated);
  return Number.isFinite(created) && created < now - RETENTION_MS;
}

async function deleteExpiredAlertPhotos(bucket, now = Date.now()) {
  const counts = { scanned: 0, deleted: 0, failed: 0 };
  let attempted = 0;
  let pageToken;
  do {
    let files, nextPage;
    try {
      [files, nextPage] = await bucket.getFiles({
        prefix: PREFIX,
        autoPaginate: false,
        maxResults: Math.min(BATCH_SIZE, MAX_DELETE_ATTEMPTS - attempted),
        pageToken,
      });
    } catch {
      counts.failed++;
      break;
    }
    counts.scanned += files.length;
    const expired = files.filter(({ name, metadata }) =>
      name.startsWith(PREFIX) &&
      isExpiredAlertPhoto(metadata?.timeCreated, now) &&
      /^[1-9]\d*$/.test(metadata.generation)
    );
    attempted += expired.length;
    await Promise.all(expired.map(async (file) => {
      try {
        await file.delete({ ifGenerationMatch: file.metadata.generation });
        counts.deleted++;
      } catch (error) {
        if (error.code !== 404 && error.code !== 412) counts.failed++;
      }
    }));
    pageToken = nextPage?.pageToken;
  } while (pageToken && attempted < MAX_DELETE_ATTEMPTS);
  return counts;
}

module.exports = { isExpiredAlertPhoto, deleteExpiredAlertPhotos };

const { setTimeout: delay } = require("node:timers/promises");

async function alertPhotoUrl(bucketFor, deviceId, { ts, type }, { timeoutMs = 8000, pollMs = 500 } = {}) {
  if (!Number.isFinite(ts) || typeof type !== "string" || !/^[a-z0-9_-]+$/i.test(type) || deviceId.includes("/")) return null;
  const name = `alert_photos/${deviceId}/${ts}-${type}.jpg`;
  const timer = new AbortController();

  async function poll() {
    const bucket = bucketFor();
    const file = bucket.file(name);
    while (!timer.signal.aborted) {
      try {
        const [metadata] = await file.getMetadata();
        const tokens = metadata?.metadata?.firebaseStorageDownloadTokens;
        const token = typeof tokens === "string" && tokens.split(",").map((value) => value.trim()).find(Boolean);
        if (!token) return null;
        return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket.name)}/o/${encodeURIComponent(name)}?alt=media&token=${encodeURIComponent(token)}`;
      } catch (error) {
        if (Number(error.code) !== 404) return null;
        await delay(pollMs, null, { signal: timer.signal });
      }
    }
    return null;
  }

  try {
    return await Promise.race([poll(), delay(timeoutMs, null, { signal: timer.signal })]);
  } catch {
    return null;
  } finally {
    timer.abort();
  }
}

module.exports = { alertPhotoUrl };

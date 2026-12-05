"""One shared copy of an alert photo, in Firebase Storage (card #87177).

The Jetson blurs faces once, uploads the JPEG once to alert_photos/<deviceId>/<ts>-<type>.jpg with its device
account, and every notifier (Discord here, the LINE alert function in the cloud) shows the same link. No notifier
uploads the photo to its own service. The name is built from the alert's ts and type, so the cloud side finds the
photo without any extra field in the alert record. Objects are deleted after a day by the bucket lifecycle rule
(dashboard/storage.lifecycle.json).

A link carries a random token and is the only way to read the photo: storage rules deny listing and public reads.
`uploader.storage_bucket` in config.yaml (empty = photos are not shared) names the bucket.
"""
import logging
import threading

log = logging.getLogger("photo_share")

UPLOAD_URL = "https://firebasestorage.googleapis.com/v0/b/%s/o"
MAX_BYTES = 1000000
KEEP = 50


def photo_name(device_id, alert):
    return "alert_photos/%s/%d-%s.jpg" % (device_id, int(alert.get("ts") or 0), alert.get("type") or "alert")


def download_url(bucket, name, token):
    from urllib.parse import quote
    return "https://firebasestorage.googleapis.com/v0/b/%s/o/%s?alt=media&token=%s" % (bucket, quote(name, safe=""), token)


class PhotoShare(object):
    def __init__(self, bucket, device_id, auth, session, timeout=15.0):
        self.bucket = bucket
        self.device_id = device_id
        self.auth = auth
        self.session = session
        self.timeout = timeout
        self._done = {}
        self._lock = threading.Lock()

    def url_for(self, jpeg, alert):
        """The shared link for this alert's photo, or None. Uploads at most once per alert."""
        name = photo_name(self.device_id, alert)
        with self._lock:
            if name in self._done:
                return self._done[name]
        url = self._upload(name, jpeg)
        with self._lock:
            self._done[name] = url
            while len(self._done) > KEEP:
                self._done.pop(next(iter(self._done)))
        return url

    def _upload(self, name, jpeg):
        if not jpeg or len(jpeg) > MAX_BYTES:
            log.warning("photo not shared: empty or over %d bytes", MAX_BYTES)
            return None
        token = self.auth.token()
        if not token:
            return None
        try:
            r = self.session.post(UPLOAD_URL % self.bucket, params={"name": name}, data=jpeg, timeout=self.timeout,
                                  headers={"Authorization": "Firebase " + token, "Content-Type": "image/jpeg"})
        except Exception as e:
            log.warning("photo upload failed: %s", type(e).__name__)
            return None
        if r.status_code == 401:
            self.auth.invalidate()
        if r.status_code != 200:
            log.warning("photo upload refused: HTTP %s", r.status_code)
            return None
        try:
            tokens = r.json().get("downloadTokens") or ""
        except ValueError:
            return None
        first = tokens.split(",")[0]
        return download_url(self.bucket, name, first) if first else None

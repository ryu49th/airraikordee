from cloud.photo_share import PhotoShare, download_url, photo_name

ALERT = {"ts": 1794384000, "type": "pm_high"}


class Auth(object):
    def __init__(self, token="idtok"):
        self._t = token
        self.invalidated = 0

    def token(self):
        return self._t

    def invalidate(self):
        self.invalidated += 1


class Resp(object):
    def __init__(self, status, body):
        self.status_code = status
        self._b = body

    def json(self):
        return self._b


class Session(object):
    def __init__(self, resp):
        self.resp = resp
        self.posts = []

    def post(self, url, **kw):
        self.posts.append((url, kw))
        return self.resp


def test_name_and_link_are_built_from_the_alert():
    assert photo_name("dev1", ALERT) == "alert_photos/dev1/1794384000-pm_high.jpg"
    assert download_url("b", "alert_photos/dev1/x.jpg", "T") == \
        "https://firebasestorage.googleapis.com/v0/b/b/o/alert_photos%2Fdev1%2Fx.jpg?alt=media&token=T"


def test_uploads_once_per_alert_and_returns_the_link():
    s = Session(Resp(200, {"downloadTokens": "tok1,tok2"}))
    share = PhotoShare("bkt", "dev1", Auth(), s)
    url = share.url_for(b"jpegbytes", ALERT)
    assert url.endswith("?alt=media&token=tok1") and "alert_photos%2Fdev1%2F1794384000-pm_high.jpg" in url
    assert share.url_for(b"jpegbytes", ALERT) == url
    assert len(s.posts) == 1
    kw = s.posts[0][1]
    assert kw["headers"]["Authorization"] == "Firebase idtok" and kw["params"]["name"].startswith("alert_photos/dev1/")


def test_failures_give_no_link_and_never_raise():
    assert PhotoShare("b", "d", Auth(), Session(Resp(403, {}))).url_for(b"x", ALERT) is None
    assert PhotoShare("b", "d", Auth(None), Session(Resp(200, {}))).url_for(b"x", ALERT) is None
    assert PhotoShare("b", "d", Auth(), Session(Resp(200, {}))).url_for(b"x", ALERT) is None
    assert PhotoShare("b", "d", Auth(), Session(Resp(200, {"downloadTokens": "t"}))).url_for(b"", ALERT) is None
    a = Auth()
    assert PhotoShare("b", "d", a, Session(Resp(401, {}))).url_for(b"x", ALERT) is None and a.invalidated == 1

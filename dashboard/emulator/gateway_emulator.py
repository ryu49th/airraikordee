"""Run a gateway module against the Firebase emulators: python gateway_emulator.py cloud.uploader

Only the sign-in URLs and the database namespace differ from the Jetson; the module code is unchanged.
Run with gateway/ as the working directory and on PYTHONPATH.
"""
import importlib
import sys

import requests

from cloud.uploader import DeviceAuth

DeviceAuth.SIGN_IN = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword"
DeviceAuth.REFRESH = "http://127.0.0.1:9099/securetoken.googleapis.com/v1/token"

_request = requests.Session.request


def request(self, method, url, params=None, **kwargs):
    if url.startswith("http://127.0.0.1:9000/"):
        params = dict(params or {}, ns="demo-ab")
    return _request(self, method, url, params=params, **kwargs)


requests.Session.request = request
importlib.import_module(sys.argv[1]).main()

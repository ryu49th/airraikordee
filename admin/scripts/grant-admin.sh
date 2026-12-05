#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

if [[ $# -ne 1 || ! $1 =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]]; then
  printf 'Usage: %s EMAIL\n' "${0##*/}" >&2
  exit 2
fi

command -v firebase >/dev/null
command -v python3 >/dev/null
project_path=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../dashboard" && pwd)
temp_root=${TMPDIR:-/tmp}
if [[ -d /dev/shm && -w /dev/shm ]]; then temp_root=/dev/shm; fi
scratch=$(mktemp -d "${temp_root%/}/airraikordee-grant.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export CI=true
unset DEBUG FIREBASE_DEBUG NODE_DEBUG FIREBASE_TOKEN GOOGLE_APPLICATION_CREDENTIALS

(
  cd -- "$scratch"
  if ! firebase auth:export lookup.json --format=json --project airraikordee --non-interactive >/dev/null 2>&1; then
    printf 'Firebase Auth lookup failed. Check the Firebase CLI login and project permissions.\n' >&2
    exit 1
  fi
)

uid=$(python3 - "$scratch/lookup.json" "$1" <<'PY'
import json
import re
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    records = json.load(source)["users"]

email = sys.argv[2].casefold()
matches = [entry for entry in records if (entry.get("email") or "").casefold() == email]
if len(matches) != 1 or matches[0].get("disabled") or (
    email.startswith("device-") and email.endswith("@devices.airraikordee.example")
):
    sys.exit("Expected one enabled login with that email.")
uid = matches[0].get("localId", "")
if not uid or len(uid.encode()) > 128 or re.search(r"[.#$\[\]/\x00-\x1f\x7f]", uid):
    sys.exit("Firebase returned an invalid UID.")
print(uid)
PY
)
rm -- "$scratch/lookup.json"
if ! (
  cd -- "$scratch"
  firebase database:set "/admin_users/$uid" --data true --project airraikordee \
    --instance airraikordee-default-rtdb --config "$project_path/firebase.json" --non-interactive --force
) >/dev/null 2>&1; then
  printf 'Firebase allowlist write failed. Check Realtime Database permissions.\n' >&2
  exit 1
fi
printf 'Access granted.\n'

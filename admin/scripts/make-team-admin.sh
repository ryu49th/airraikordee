#!/usr/bin/env bash
# Shared team admin for the admin web: create, reset, extend or switch off.
# Usage: airraikordee-make-team-admin.sh [create|reset|extend DATE|off]
set -euo pipefail
set +x
umask 077
export PATH="$PATH:$HOME/.nvm/versions/node/v22.23.2/bin:$HOME/wt/airraikordee-line/dashboard/emulator/node_modules/.bin"

project=airraikordee
instance=airraikordee-default-rtdb
email=team-admin@airraikordee.example
first_end=2026-12-08
gcloud=${TEAM_ADMIN_GCLOUD:-$HOME/google-cloud-sdk/bin/gcloud}
scratch=
done_ok=0

finish() {
  [[ -z $scratch ]] || rm -rf -- "$scratch"
  (( done_ok )) || printf 'FAILED: nothing was confirmed.\n' >&2
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

stop() {
  printf '%s\n' "$1" >&2
  exit "${2:-1}"
}

mode=${1:-create}
until_date=${2:-}
case $mode in
  create|reset|off) [[ $# -le 1 ]] || stop "Usage: ${0##*/} [create|reset|extend YYYY-MM-DD|off]" 2 ;;
  extend) [[ $# -eq 2 && $until_date =~ ^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$ ]] ||
    stop "Usage: ${0##*/} extend YYYY-MM-DD (Bangkok date, last day it still works)" 2 ;;
  *) stop "Usage: ${0##*/} [create|reset|extend YYYY-MM-DD|off]" 2 ;;
esac

command -v firebase >/dev/null || stop 'The firebase command was not found.'
command -v python3 >/dev/null || stop 'The python3 command was not found.'
[[ -x $gcloud ]] || stop 'The gcloud command was not found. Run airraikordee-gcloud-lifecycle.sh once to install and log in.'
if [[ $mode == create || $mode == reset ]]; then
  [[ -t 1 ]] || stop 'Run this in a terminal: the password is shown there once and nowhere else.'
fi

# End of the last allowed day, exclusive, in epoch milliseconds (Bangkok time).
end_of_day() {
  local seconds
  seconds=$(TZ=Asia/Bangkok date -d "$1 + 1 day" +%s) || stop 'Could not read that date.'
  printf '%s000' "$seconds"
}

now_ms=$(( $(date +%s) * 1000 ))
case $mode in
  extend)
    new_end=$(end_of_day "$until_date")
    (( new_end > now_ms )) || stop 'That date is already over.'
    (( new_end - now_ms <= 90 * 86400000 )) || stop 'Give a date at most 90 days from now.'
    ;;
  *) new_end=$(end_of_day "$first_end") ;;
esac

temp_root=${TMPDIR:-/tmp}
if [[ -d /dev/shm && -w /dev/shm ]]; then temp_root=/dev/shm; fi
scratch=$(mktemp -d "${temp_root%/}/airraikordee-team.XXXXXXXX")
printf '{}\n' > "$scratch/firebase.json"
export CI=true
unset DEBUG FIREBASE_DEBUG NODE_DEBUG FIREBASE_TOKEN GOOGLE_APPLICATION_CREDENTIALS

run_firebase() {
  (cd -- "$scratch" && firebase "$@" --project "$project" --config "$scratch/firebase.json" --non-interactive)
}

case $mode in
  create) what="create (or keep) the shared admin account $email" ;;
  reset)  what="set a NEW password for $email and sign out every session" ;;
  extend) what="let $email work until the end of $until_date (Bangkok)" ;;
  off)    what="switch $email off now" ;;
esac
printf 'Project: %s\nAction:  %s\n' "$project" "$what"
phrase=${mode^^}
printf 'Type %s to continue: ' "$phrase"
read -r answer || answer=
[[ $answer == "$phrase" ]] || stop 'Not confirmed. Nothing was changed.'

read -r -d '' program <<'PY' || true
import json
import math
import os
import re
import secrets
import sys
import time
import urllib.error
import urllib.request

mode, project, email = sys.argv[1:4]
token = sys.stdin.readline().strip()
base = "https://identitytoolkit.googleapis.com"
override = os.environ.get("TEAM_ADMIN_API_BASE", "")
if override:
    if not re.fullmatch(r"http://127\.0\.0\.1:\d+", override):
        sys.exit("TEAM_ADMIN_API_BASE may only point at 127.0.0.1.")
    base = override


def call(path, body):
    request = urllib.request.Request(
        f"{base}/v1/projects/{project}/{path}", data=json.dumps(body).encode(), method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "x-goog-user-project": project})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as failure:
        sys.exit(f"Identity service refused the request (HTTP {failure.code}).")
    except (urllib.error.URLError, OSError):
        sys.exit("Could not reach the identity service.")


def passphrase():
    listing = next((n for n in (os.environ.get("TEAM_ADMIN_WORDS"), "/usr/share/dict/american-english", "/usr/share/dict/words")
                    if n and os.path.isfile(n)), None)
    if not listing:
        sys.exit("No word list found (install a dictionary package or set TEAM_ADMIN_WORDS to a file).")
    pool = sorted({w for w in open(listing, encoding="utf-8").read().split()
                   if re.fullmatch(r"[a-z]{4,8}", w)})
    if len(pool) < 4096:
        sys.exit("The word list is too small.")
    words = [secrets.choice(pool) for _ in range(6)]
    digits = "".join(secrets.choice("0123456789") for _ in range(4))
    if math.log2(len(pool)) * 6 + math.log2(10) * 4 < 60:
        sys.exit("The passphrase would be too weak.")
    return "-".join(words) + "-" + digits


found = call("accounts:lookup", {"email": [email]}).get("users") or []
if len(found) > 1:
    sys.exit("More than one account has that email.")
account = found[0] if found else None
if mode in ("reset", "off", "extend") and not account:
    sys.exit("The shared account does not exist yet. Run create first.")

password = ""
state = "exists"
if mode == "create" and not account:
    password = passphrase()
    made = call("accounts", {"email": email, "password": password, "emailVerified": False})
    account = {"localId": made.get("localId", "")}
    state = "created"
elif mode == "reset":
    password = passphrase()
    call("accounts:update", {"localId": account["localId"], "password": password, "disableUser": False,
                             "validSince": str(int(time.time()))})
    state = "reset"
elif mode == "off":
    call("accounts:update", {"localId": account["localId"], "disableUser": True, "validSince": str(int(time.time()))})
    state = "off"
uid = account["localId"]
if not uid or len(uid.encode()) > 128 or re.search(r"[^A-Za-z0-9:_-]", uid):
    sys.exit("The identity service returned an unusable UID.")
print(uid)
print(state)
print(password)
print("done")
PY

token=$("$gcloud" auth print-access-token 2>/dev/null) || stop 'gcloud is not logged in. Run airraikordee-gcloud-lifecycle.sh once to log in.'
[[ -n $token ]] || stop 'gcloud gave no access token.'
mapfile -t result < <(printf '%s\n' "$token" | python3 -I -c "$program" "$mode" "$project" "$email")
unset token
[[ ${result[3]:-} == done ]] || stop 'The account step failed. Nothing was granted.'
uid=${result[0]}
state=${result[1]}
pw=${result[2]}
unset result

write_node() {
  run_firebase database:set "$1" --data "$2" --instance "$instance" --force >/dev/null 2>&1 ||
    stop "The write to $1 failed. Check Realtime Database permissions."
}
read_node() {
  run_firebase database:get "$1" --instance "$instance" 2>/dev/null ||
    stop "Could not read $1 back. Run this again to check it."
}

flag="/admin_shared_accounts/$uid"
if [[ $mode == off ]]; then
  write_node "/admin_users/$uid" false
  [[ $(read_node "/admin_users/$uid") == false ]] || stop 'The allowlist entry did not read back as false.'
  done_ok=1
  printf 'OK: %s is switched off.\n' "$email"
  exit 0
fi

if [[ $mode == extend ]]; then
  write_node "$flag" "{\"expiresAt\":$new_end}"
else
  current=$(read_node "$flag")
  if [[ $current == null || -z $current ]]; then write_node "$flag" "{\"expiresAt\":$new_end}"; fi
  write_node "/admin_users/$uid" true
  [[ $(read_node "/admin_users/$uid") == true ]] || stop 'The allowlist entry did not read back as true.'
fi
expiry=$(read_node "$flag/expiresAt")
[[ $expiry =~ ^[0-9]+$ ]] || stop 'The expiry flag did not read back.'

done_ok=1
printf 'OK: %s (UID %s) is %s.\n' "$email" "$uid" "$state"
printf 'Works until: %s (Bangkok)\n' "$(TZ=Asia/Bangkok date -d "@$(( expiry / 1000 - 1 ))" '+%Y-%m-%d %H:%M')"
if [[ -n $pw ]]; then
  printf 'Password (shown once, copy it now):\n\n  %s\n\n' "$pw"
  unset pw
elif [[ $mode == create ]]; then
  printf 'The account already existed, so its password was not changed. Use reset for a new one.\n'
fi

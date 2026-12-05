#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

project=airraikordee
instance=airraikordee-default-rtdb
scratch=
done_ok=0

finish() {
  [[ -z $scratch ]] || rm -rf -- "$scratch"
  (( done_ok )) || printf 'FAILED: admin access was not confirmed.\n' >&2
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

stop() {
  printf '%s\n' "$1" >&2
  exit "${2:-1}"
}

email=${1:-}
if [[ $# -eq 0 ]]; then
  printf 'Sign-in email: '
  read -r email || email=
fi
[[ $# -le 1 && $email =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]] || stop "Usage: ${0##*/} [EMAIL]" 2

command -v firebase >/dev/null || stop 'The firebase command was not found.'
command -v python3 >/dev/null || stop 'The python3 command was not found.'
temp_root=${TMPDIR:-/tmp}
if [[ -d /dev/shm && -w /dev/shm ]]; then temp_root=/dev/shm; fi
scratch=$(mktemp -d "${temp_root%/}/airraikordee-grant.XXXXXXXX")
printf '{}\n' > "$scratch/firebase.json"
export CI=true
unset DEBUG FIREBASE_DEBUG NODE_DEBUG FIREBASE_TOKEN GOOGLE_APPLICATION_CREDENTIALS

run_firebase() {
  (cd -- "$scratch" && firebase "$@" --project "$project" --config "$scratch/firebase.json" --non-interactive)
}

run_firebase auth:export lookup.json --format=json >/dev/null 2>&1 ||
  stop 'Firebase Auth lookup failed. Check the Firebase CLI login and project permissions.'

account=$(python3 -I - "$scratch/lookup.json" "$email" <<'PY'
import json
import re
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    records = json.load(source)["users"]

email = sys.argv[2].casefold()
matches = [entry for entry in records if (entry.get("email") or "").casefold() == email]
if len(matches) != 1:
    sys.exit("Expected exactly one account with that email.")
record = matches[0]
uid = record.get("localId", "")
if not uid or len(uid.encode()) > 128 or re.search(r"[^A-Za-z0-9:_-]", uid):
    sys.exit("Firebase returned an unusable UID.")
providers = [item.get("providerId", "") for item in record.get("providerUserInfo") or []]
if record.get("passwordHash"):
    providers.append("password")
names = ", ".join(sorted(re.sub(r"[^A-Za-z0-9._-]", "?", name) for name in set(providers) if name))
print(uid)
print(names or "none listed")
if record.get("disabled"):
    sys.exit("This account is disabled.")
if email.startswith("device-") and email.endswith("@devices.airraikordee.example"):
    sys.exit("A device account cannot be an admin.")
if record.get("emailVerified") is not True:
    sys.exit("The email of this account is not verified. Verify it, or use an account that signs in with Google.")
PY
) || stop 'The account was refused. Nothing was changed.'
rm -f -- "$scratch/lookup.json"
{ read -r uid; read -r providers; } <<< "$account"

printf 'Project:   %s\nEmail:     %s (verified)\nUID:       %s\nProviders: %s\n' "$project" "$email" "$uid" "$providers"
printf 'Type GRANT to give this account full admin access: '
read -r answer || answer=
[[ $answer == GRANT ]] || stop 'Not confirmed. Nothing was changed.'

run_firebase database:set "/admin_users/$uid" --data true --instance "$instance" --force >/dev/null 2>&1 ||
  stop 'The allowlist write failed. Check Realtime Database permissions.'
stored=$(run_firebase database:get "/admin_users/$uid" --instance "$instance" 2>/dev/null) ||
  stop 'The entry was written but could not be read back. Run this again to check it.'
[[ $stored == true ]] || stop 'The entry did not read back as true.'

done_ok=1
printf 'OK: admin access granted to %s (UID %s).\n' "$email" "$uid"

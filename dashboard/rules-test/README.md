# Database rules tests

Tests `../database.rules.json` with the Firebase Realtime Database emulator. Needs Node 18+ and Java 21 (the emulator).

```
cd dashboard/rules-test
npm install
npm test
```

Cases cover: owner reads and writes `config` (range and format checks), stranger and signed-out users denied, device account writes telemetry / env / state / history / cause / alerts / health in one multi-path PATCH, owner cannot write telemetry, `ui_cmd` create-only (device deletes after handling), `feedback` create-only, client writes to `claims` and `users/(uid)/devices` denied (the `claimDevice` callable owns them), `deviceSecrets` write-only for the owner, and session checks on every owner path: unverified email denied, LINE session denied after unlink or relink, custom-token session before `session_cutoff` denied, hardware paths unchanged.

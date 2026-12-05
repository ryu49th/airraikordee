# User app (user-app/)

End-user app for normal home users: one air-quality status and the fan on the first screen, the data-heavy views behind "รายละเอียด". Replaces nothing in `dashboard/` (Lee's plain dashboard stays as is).

## Run
- `cd user-app && npm install && npm run dev` (mock world, no Firebase needed). `npm test`, `npm run typecheck`, `npm run build` (output `user-app/dist`, relative paths, any static server works).
- `/` shows two pretend phones (owner and member) with a fake LINE chat each; `?view=app` shows only the app, `?view=line` only the chat.
- Windows demo: `run-demo.bat` starts Lee's dashboard on :8000 and this app on :8001 side by side.

## Production and demo builds
- `npm run build` is the real app: Firebase on the current database rules (one person per unit; members, invites, room names and activity are hidden), email or LINE sign-in. It reads `/config.js` (public values, written at deploy time, not committed).
- `VITE_DEV_MODE=true npm run build` is the demo with pretend data; none of it is in the real build.
- Adapter check on the deployed rules: see the header of `src/lib/rules.emulator.test.ts`.

## LIFF entry pages
- `/register` and `/add` (also `#/add` and `?liff.state=/add`) open the app on registration. `/add` works when a house already exists.
- `VITE_LIFF_ID` at build time turns LIFF on; without it, or outside LINE, a banner says the data is sample data.
- `user-app/firebase.json` has the SPA rewrite. Not deployed: the hosting address and the LIFF endpoint are still to be chosen.

## Registering a device
- Sign in at step 1, then enter the code on the device at step 2 (typed, scanned, or `?code=` in the address). The button "ลงทะเบียน" claims the device. After a successful claim, owners continue to step 3 to name the place and room. A wrong or used code stays on step 2 with the message under the field and the typed code kept.
- A scanned or linked code first asks "ลงทะเบียนเครื่อง V2LM-5EN8?" and claims on confirm.
- Step 3 names the place and room (skippable, keeping "บ้านของเรา" and "ห้องนั่งเล่น"). The names are saved by calling `claimDevice` again with `house`; the step is not shown to someone who is not the owner.
- `?view=states` (demo build only) shows every error and waiting state on one page.

## Fan controls

- Mobile and desktop use **เบา** (30%), **อัตโนมัติ** (adjusts to dust levels), and **แรงสุด** (100%). LINE quick replies use the same labels and settings. The percentage above the buttons comes from the fan's latest report.
- The manual presets write `fan_mode: "manual"` and `manual_fan_pct: 30` or `100`. Automatic mode writes `fan_mode: "auto"` and clears `manual_fan_pct`. The default night schedule caps automatic speed at 35% from 22:00 to 06:00.

## Layers
- `src/lib/backend.ts`: the one interface the screens use (houses, claim, invite, fan, night, history, alerts).
- `src/lib/world.ts`: mock backend. One shared in-memory world; every phone listens to it, so a change by one person reaches the others like Firebase listeners. Sensor values move on their own; "cook" and "device offline" buttons exist for the demo.
- `src/lib/firebaseBackend.ts`: the real adapter on the protocol.md paths. Not wired into `App.tsx`. Typechecked only, never run against a database.
- `src/AppRoot.tsx` is what a LIFF page opens; `src/line/LineChat.tsx` is the pretend LINE (rich menu, Flex alert, chat answers, LIFF sheet).

## Multi-person houses: protocol additions (not in protocol.md yet)
A house is a device. Missing numbers stay null in the app (never 0 or invented): the adapter shows "–" or hides the row. New paths: `devices/(id)/members/(uid)`, `invites/(code)`, `devices/(id)/activity/(push)` `{ts, uid, name, text}`, plus `meta` (house and room name). Database rules must allow: a member reads the unit and writes `config`; an owner creates invites and removes members; a joiner reads one invite code and links the unit under `users/(uid)/devices`. This needs a rules change and emulator tests (`dashboard/rules-test`) before any real use, and Lee's agreement. Also open: `night_enabled`, `night_fan_max_pct` (listed in protocol.md, ignored by `decision.py`), filter life (the adapter assumes 2,000 h), outdoor PM2.5 (the app shows it in the mock only).

## Database rules the real adapter needs before any use (blocker, not written yet)
Client checks (owner-only invite/remove/transfer, last owner cannot leave) exist in the adapter but are NOT security: the rules must enforce all of these, with emulator tests for each (`dashboard/rules-test`), and Lee must agree because `protocol.md` is the team's contract:
1. `devices/(id)/members/(uid)`: a signed-in user may write only their own entry, with `role:"member"`, and only while a valid invite for that device exists; only an owner changes roles or removes others; the last owner cannot be removed or demoted by someone else. Leaving: a user may delete their own entry and their own `users/(uid)/devices/(id)` link, except an owner while other members remain (the sole owner may leave).
2. `invites/(code)`: create-only, by an owner of `deviceId`; readable once by the joiner (never listable); `expiresTs` compared with server `now`; deleted or marked used after joining (today it is never removed).
3. Claim: `users/(uid)/devices/(id)`, `claims/(code)/used`, the owner entry, `meta` and an activity line are written in ONE multi-path update. This replaces the two-step order of protocol.md ("link first, then used; the other order is denied"): in a multi-path update the rules see the old root, so the existing rule will refuse it. Lee has to change both the protocol text and the rule, and the rules must refuse a second claimant.
4. An owner may delete another user's `users/(uid)/devices/(id)` link (member removal is atomic with deleting `members/(uid)`, so without this rule every removal fails). The joiner's own link is written as `{code: "invite:XXXXXX"}`; the existing `users/(uid)/devices` rule checks `claims/(code).used == false`, so it must also accept an invite path.
4a. The join writes an activity line in the same multi-path update as the member entry; at that moment the joiner is not a member in the old root, so the rule must accept that one activity line under the same valid-invite condition (or the join is refused as a whole).
4b. A member reads the unit and writes `config`, `feedback`, `ui_cmd`, `activity` exactly like the owner does today in protocol.md.
4c. An `activity` line must have `uid == auth.uid` (otherwise any member could post a line under someone else's name), `ts` within a small window of server `now`, `name` a string of at most 30 characters; lines are append-only for members. Do NOT require `name` to equal `members/(uid)/name`: the name comes from the current LINE profile and the member entry is written once, so an equality rule would make the app read-only after a LINE name change (every config, remove or leave write carries an activity line). On claim and join the rules check this line against the NEW data, since in the old root the writer is not yet a member.
5. `devices/(id)/invite`: written by owners only. `devices/(id)/meta`: written by owners only.
Known gap: when the last owner leaves, `claims/(code)/used` stays true (an admin must release it for resale). The mock releases it; the adapter cannot.

## Feature map (Lee's dashboard to this app)
| Lee's feature | Here |
|---|---|
| overview, PM2.5 band, fan, room | home |
| history 1 h / 24 h / 7 d, 4 metrics, threshold | details, ประวัติ |
| cause and the "not this cause" feedback | details, ประวัติ (bottom card) |
| charging box (node 2) | details, เครื่อง |
| system health, filter | details, เครื่อง |
| alerts | details, แจ้งเตือน |
| settings (pm alert, night, filter reset, rename) | details, ตั้งค่า |
| link code to LINE | not needed: the app opens inside LINE (LIFF), the account is the LINE account |
| members, invite, roles | new, members sheet |

## To check with the emulator
Whether Firebase cancels an open listener as soon as a rules-relevant write removes access, or only when the sign-in token refreshes (up to an hour). The app shows "you are no longer in this house" only when the listener is cancelled with permission denied; if the SDK keeps the old listener alive, a removed member would keep seeing live data until the token refresh. Test this together with the rules.

## LIFF settings
The home layout assumes LIFF size **Full** (the LIFF app size in the LINE console). Compact and Tall hide the bottom of the screen. The ring already shrinks on short screens, down to 150 px.

## Not done
Real LIFF (`liff.init`), real LINE messages (Flex, rich menu images), real QR scan (the camera is a mock), AI chat (canned answer), Firebase rules, Safari and a real phone check.

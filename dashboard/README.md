# Dashboard

Static web page + Firebase Realtime Database + Auth. No build step: plain HTML, CSS and ES modules,
Firebase JS SDK 10.12.2 loaded from gstatic.

Paths and field names follow Farn's Firebase data contract (13 Nov 2026). The dashboard reads
`devices/(deviceId)/…` and writes only `config`, `feedback` and the claim (`users/(uid)/devices`, `claims/(code)`).

## Run it

**Demo mode (no Firebase):** serve `public/` and open it. Without `public/config.js` (or with `?demo=1`)
the page makes up a unit with 7 days of history and streams new values every second.

```bash
cd dashboard/public && python3 -m http.server 8000     # then open http://localhost:8000
```

Opening `index.html` straight from Finder does not work (ES modules need http).

**Real project:** copy `public/config.example.js` to `public/config.js` and paste the web app config from
Firebase console → Project settings → Your apps. `config.js` is git-ignored. Sign in with an owner account,
then claim a unit with the code on its sticker.

**Skip the login while testing:** after one owner account has claimed the unit, add
`export const devLogin = { email: "...", password: "..." };` to your own `public/config.js` (git-ignored) and
the page signs in by itself. Use a throwaway test account. Login cannot be removed for real: the database
rules only let a signed-in owner read a unit (E5).

**Deploy (DB-12):** `npm i -g firebase-tools`, `firebase login`, make sure `public/config.js` exists, then from
`dashboard/`: `firebase deploy --only hosting --project airraikordee` (page only). The LINE page needs the newer database
rules and the functions, so use the full command under LINE below for this branch.

## Screens

| Tab | Reads | Writes |
|---|---|---|
| ภาพรวม (AIR-50, 54) | `telemetry/node1/latest`, `env/latest`, `state`, `cause/latest`, `telemetry/node2/latest` | `feedback/{push}` = `{cause_ts, correct, true_cause}` |
| ประวัติ (AIR-51) | 1 h / 24 h: `history/node1` `limitToLast(60 / 1440)`; 7 d: `history/node1_m15` `limitToLast(672)`, or `history/node1` `limitToLast(10080)` while the unit has no 15-minute rows | |
| ที่ชาร์จ (AIR-53) | `telemetry/node2/latest` | |
| แจ้งเตือน (AIR-55) | `alerts`, last 50 | |
| สถานะระบบ (AIR-56) | `health`, `config.filter_reset_ts` | |
| ตั้งค่า (AIR-57) | `config` | `config`: `pm_alert`, `fan_mode`, `manual_fan_pct`, `night_start`, `night_end`, `filter_reset_ts` |

The whole unit shows as offline when `telemetry/node1/latest.ts` is older than 90 s (`health` has no `ts`
in the contract).

## Files

- `public/index.html`, `public/style.css`: all screens, light and dark theme, works from 360 px wide.
- `public/js/app.js`: sign-in, claim, subscriptions, rendering.
- `public/js/logic.js`: pure helpers (PM2.5 bands, offline check, config validation, history series). Tested.
- `public/js/store.js`: the Firebase back end and the in-memory demo back end behind one small API.
- `public/js/demo.js`: fake data for demo mode. `public/js/chart.js`: small SVG line chart, no library.

Tests: `node --test dashboard/test/*.test.mjs` (Node 18+).

## LINE

One LINE Official Account is the user's front door. `functions/` holds three Cloud Functions (asia-southeast1,
Blaze plan needed):

| Function | Trigger | What it does |
|---|---|---|
| `lineWebhook` | HTTPS, signed by LINE | `เชื่อม <code>`, `ข้อมูล`, `สาเหตุ`, `พัดลม 60` / `พัดลม ออโต้`, `แดชบอร์ด`, `ยกเลิก`; other text goes to a free-tier LLM (Gemini), 15 questions a day per user and 200 a day for the whole project (`ops/ai/dailyCap`; `ops/ai/enabled = false` switches the assistant off; today's count is in `ops/ai/count`) |
| `lineAlert` | new `devices/{id}/alerts/{key}` | pushes the alert with Thai advice to every linked owner of the unit; records older than 15 minutes are not pushed; `config.notify.line.enabled = false` turns it off |
| `lineLogin` | HTTPS from the LIFF page | checks the LINE ID token and returns a Firebase custom token for the linked account |

The admin console can switch LINE push and AI on or off and set the LINE push caps. LINE counts each
recipient toward its monthly and daily usage. Its daily cap defaults to 50 and rolls over at midnight
in Bangkok. Critical pushes can exceed the daily cap and still use the monthly budget. LINE's own quota
is managed in the LINE console. The gateway writes in-app alerts independently of push delivery.

**Linking:** the owner signs in on the dashboard, adds the unit, opens Settings > LINE and makes a code
(`users/(uid)/linkcode`), then sends `เชื่อม <code>` in the chat. The bot uses the code once.

**Setup:**
1. LINE Developers: a Messaging API channel (auto-reply and greeting off) and, under the same provider, a LINE Login
   channel with a LIFF app (size Full, scopes `profile openid`, endpoint = the Hosting URL).
2. `functions/.env.airraikordee` (not secret, committed): `LIFF_ID` and `LINE_LOGIN_CHANNEL_ID`
3. `firebase functions:secrets:set LINE_CHANNEL_SECRET`, `LINE_CHANNEL_TOKEN`, `GEMINI_API_KEY`
4. In `public/config.js` add `export const liff = {...}` (see `config.example.js`).
5. `cd functions && npm ci`, then `firebase deploy --only database,functions,hosting --project airraikordee` (the database rules go first: the page needs `linkcode_ts`, the code format and the owner's read of `users/(uid)/line`; hosting without them shows no linked status and cannot make a code)
6. Put the `lineWebhook` URL in the Messaging API channel and turn "Use webhook" on.
7. The service account that runs `lineLogin` needs the role "Service Account Token Creator" (custom tokens).
8. Rich menu: `LINE_CHANNEL_TOKEN=... LIFF_ID=... node line/richmenu.mjs`

To regenerate the rich menu PNGs and their documentation copies, run these commands from `dashboard/`.

```bash
npm ci --prefix emulator
npm exec --prefix emulator -- playwright-core install chromium
./line/render-richmenu.sh
```

**Test:** `node --test test/*.test.mjs` (pure parts), and `emulator/` (the three functions against the Firebase
emulators with a local stand-in for LINE and Gemini; needs Java 21).

**End to end with the simulators:** `cd emulator && npm run e2e` runs sim_node1/sim_node2, decision, health, uploader
and config_listener against the emulators and watches the page in Chrome. It needs an MQTT broker (`MQTT_PORT`,
default 11884), a Python with `gateway/requirements.txt` (`PY=`), and `MINUTES=12` to reach the 10-minute PM alert.

## Not here yet

- **Uploader side**: the gateway `uploader.py` (branch `gateway/bridge-uploader`) does not yet read `config`
  or `feedback`, and writes `state.alerts` as type strings; the dashboard accepts both strings and objects.
- Saving the Discord webhook from the web (`deviceSecrets`, protocol.md): the webhook lives in the Jetson `.env` for now.

## Buttons that reach the unit (ui_cmd)
"หันมาหาฉัน" (overview), "หาสาเหตุตอนนี้" (dust cause), "ฉันอยู่ในห้อง ชาร์จได้" and "รีเซ็ตกล่องชาร์จ" (charging),
"ส่งข้อความทดสอบ" (Discord, settings) each push `{ts, by, cmd}` to `devices/(id)/ui_cmd`. The Jetson's
config_listener publishes it on MQTT and deletes the entry, so the page shows "เครื่องรับคำสั่งแล้ว" when the entry is
gone, or a timeout note after 20 s. In demo mode a fake unit deletes it after 1.5 s.


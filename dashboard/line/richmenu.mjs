// Creates the rich menu and makes it the default. Usage (token stays in your shell, never in a file):
import { readFile } from "node:fs/promises";
const T = process.env.LINE_CHANNEL_TOKEN, LIFF = process.env.LIFF_ID;
if (!T || !LIFF) { console.error("set LINE_CHANNEL_TOKEN and LIFF_ID"); process.exit(1); }
const H = { Authorization: "Bearer " + T };
const j = async (r) => { if (!r.ok) throw new Error(r.status + " " + (await r.text())); return r.json().catch(() => ({})); };
const w = 2500 / 3;
const area = (i, action) => ({ bounds: { x: Math.round(i * w), y: 0, width: Math.round(w), height: 843 }, action });
const { richMenuId } = await j(await fetch("https://api.line.me/v2/bot/richmenu", {
  method: "POST", headers: { ...H, "Content-Type": "application/json" },
  body: JSON.stringify({
    size: { width: 2500, height: 843 }, selected: true, name: "main", chatBarText: "เมนู",
    areas: [
      area(0, { type: "message", label: "ข้อมูล", text: "ข้อมูล" }),
      area(1, { type: "uri", label: "แดชบอร์ด", uri: "https://liff.line.me/" + LIFF }),
      area(2, { type: "message", label: "ช่วยเหลือ", text: "ช่วยเหลือ" }),
    ],
  }),
}));
await j(await fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
  method: "POST", headers: { ...H, "Content-Type": "image/png" }, body: await readFile(new URL("./richmenu.png", import.meta.url)),
}));
await j(await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${richMenuId}`, { method: "POST", headers: H }));
console.log("rich menu set", richMenuId);

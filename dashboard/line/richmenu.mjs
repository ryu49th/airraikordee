import { readFile } from "node:fs/promises";
const T = process.env.LINE_CHANNEL_TOKEN, LIFF = process.env.LIFF_ID;
if (!T || !LIFF) { console.error("set LINE_CHANNEL_TOKEN and LIFF_ID"); process.exit(1); }
const H = { Authorization: "Bearer " + T };
const j = async (r) => { if (!r.ok) throw new Error(r.status + " " + (await r.text())); return r.json().catch(() => ({})); };
const W = 2500, HT = 1686, cw = W / 2, ch = HT / 2;
const area = (i, action) => ({ bounds: { x: Math.round((i % 2) * cw), y: Math.round(Math.floor(i / 2) * ch), width: Math.round(cw), height: Math.round(ch) }, action });
const liff = (path = "") => "https://liff.line.me/" + LIFF + path;
const menu = (name, first) => ({
  size: { width: W, height: HT }, selected: true, name, chatBarText: "เมนู",
  areas: [
    area(0, first),
    area(1, { type: "uri", label: "เปิดแอป", uri: liff() }),
    area(2, { type: "message", label: "ถามผู้ช่วย", text: "ถามผู้ช่วย" }),
    area(3, { type: "message", label: "วิธีใช้", text: "ช่วยเหลือ" }),
  ],
});
export const MENUS = {
  before: menu("before", { type: "uri", label: "ลงทะเบียนเครื่อง", uri: liff("/register") }),
  after: menu("after", { type: "uri", label: "เพิ่มเครื่อง", uri: liff("/add") }),
};
if (import.meta.url === "file://" + process.argv[1]) {
  const ids = {};
  for (const [state, body] of Object.entries(MENUS)) {
    const { richMenuId } = await j(await fetch("https://api.line.me/v2/bot/richmenu", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    await j(await fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
      method: "POST", headers: { ...H, "Content-Type": "image/png" }, body: await readFile(new URL(`./richmenu-${state}.png`, import.meta.url)),
    }));
    ids[state] = richMenuId;
  }
  await j(await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${ids.before}`, { method: "POST", headers: H }));
  console.log("default (before):", ids.before);
  console.log("RICHMENU_AFTER=" + ids.after + "   <- set this in the functions environment so linked users with a device get the 'after' menu");
}

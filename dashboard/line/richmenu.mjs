import { readFile } from "node:fs/promises";
const T = process.env.LINE_CHANNEL_TOKEN, LIFF = process.env.LIFF_ID;
if (!T || !LIFF) { console.error("set LINE_CHANNEL_TOKEN and LIFF_ID"); process.exit(1); }
const H = { Authorization: "Bearer " + T };
const j = async (r) => { if (!r.ok) throw new Error(r.status + " " + (await r.text())); return r.json().catch(() => ({})); };
const W = 2500;
const grid = (cols, rows, height) => (i, action) => {
  const column = i % cols, row = Math.floor(i / cols);
  const left = Math.round(column * W / cols);
  const right = Math.round((column + 1) * W / cols);
  const top = Math.round(row * height / rows);
  const bottom = Math.round((row + 1) * height / rows);
  return { bounds: { x: left, y: top, width: right - left, height: bottom - top }, action };
};
const liff = (path = "") => "https://liff.line.me/" + LIFF + path;
const open = { type: "uri", label: "เปิดแอป", uri: liff() }, ask = { type: "message", label: "ถามผู้ช่วย", text: "ถามผู้ช่วย" }, how = { type: "message", label: "วิธีใช้", text: "ช่วยเหลือ" };
const menu = (name, HT, cols, cells) => ({ size: { width: W, height: HT }, selected: true, name, chatBarText: "เมนู", areas: cells.map((c, i) => grid(cols, cells.length / cols, HT)(i, c)) });
export const MENUS = {
  before: menu("airraikordee-before", 1686, 2, [{ type: "uri", label: "ลงทะเบียนพัดลม", uri: liff("/register") }, open, ask, how]),
  after: menu("airraikordee-after", 843, 3, [open, ask, how]),
};
const OURS = new Set(["before", "after", "airraikordee-before", "airraikordee-after"]);
if (import.meta.url === "file://" + process.argv[1]) {
  const ids = {};
  const old = ((await j(await fetch("https://api.line.me/v2/bot/richmenu/list", { headers: H }))).richmenus || []).filter((r) => OURS.has(r.name)).map((r) => r.richMenuId);
  for (const [state, body] of Object.entries(MENUS)) {
    const { richMenuId } = await j(await fetch("https://api.line.me/v2/bot/richmenu", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    await j(await fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
      method: "POST", headers: { ...H, "Content-Type": "image/png" }, body: await readFile(new URL(`./richmenu-${state}.png`, import.meta.url)),
    }));
    ids[state] = richMenuId;
  }
  await j(await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${ids.before}`, { method: "POST", headers: H }));
  console.log("default (before):", ids.before);
  for (const id of old) await fetch("https://api.line.me/v2/bot/richmenu/" + id, { method: "DELETE", headers: H });
  console.log("removed old menus:", old.length);
  console.log("RICHMENU_AFTER=" + ids.after + "   <- set this in the functions environment so linked users with a device get the 'after' menu");
}

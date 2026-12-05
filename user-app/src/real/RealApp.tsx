import { useEffect, useState } from "react";
import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, signInWithCustomToken, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { getFunctions } from "firebase/functions";
import { getDatabase, ref, update } from "firebase/database";
import { AppRoot } from "../AppRoot";
import type { Backend } from "../lib/backend";
import { loadConfig, type SiteConfig } from "../lib/config";
import { firebaseDeviceCallables } from "../lib/deviceCallables";
import { FirebaseBackend } from "../lib/firebaseBackend";
import { lineToken, type LiffSdk } from "../lib/lineSignIn";
import { LINK_ALPHABET } from "../lib/logic.js";
import { routeOf } from "../lib/route";
import { setScanner } from "../lib/scan";

const SDK = "https://static.line-scdn.net/liff/edge/2/sdk.js";
const page = "entry-card mx-auto flex h-full w-full flex-col justify-center gap-3 px-6 text-ink";

function SignInFrame({ phone, children }: { phone: boolean; children: React.ReactNode }) {
  return <div className={phone ? "mx-auto h-full max-w-[480px]" : "web-layout h-full"}><div className="entry-surface h-full bg-[#13222f]">{children}</div></div>;
}
const field = "min-h-12 w-full rounded-xl border border-glass-line bg-black/25 px-4 text-[16px]";

function loadLiff(): Promise<LiffSdk> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK;
    s.onload = () => resolve((window as unknown as { liff: LiffSdk }).liff);
    s.onerror = () => reject(new Error("LIFF SDK"));
    document.head.appendChild(s);
  });
}

type State = { step: "loading" } | { step: "error"; text: string } | { step: "signin" } | { step: "ready"; be: Backend };

export default function RealApp() {
  const [state, setState] = useState<State>({ step: "loading" });
  const [cfg, setCfg] = useState<SiteConfig | null>(null);
  const [liff, setLiff] = useState<LiffSdk | null>(null);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [route] = useState(() => routeOf(location));

  useEffect(() => {
    let off = () => {};
    (async () => {
      const c = await loadConfig();
      if (!c) return setState({ step: "error", text: "ยังไม่ได้ตั้งค่าการเชื่อมต่อของเว็บนี้" });
      setCfg(c);
      const app = initializeApp(c.firebaseConfig);
      const auth = getAuth(app), db = getDatabase(app);
      const callables = firebaseDeviceCallables(getFunctions(app, "asia-southeast1"));
      let sdk: LiffSdk | null = null;
      if (c.liff) {
        try { sdk = await loadLiff(); await sdk.init({ liffId: c.liff.id }); setLiff(sdk); if (sdk.isInClient() && sdk.isApiAvailable?.("scanCodeV2")) setScanner(async () => (await sdk!.scanCodeV2!()).value); } catch { sdk = null; }
      }
      off = onAuthStateChanged(auth, (u) => {
        if (!u) return setState({ step: "signin" });
        const be = new FirebaseBackend(db, u.uid, { name: u.displayName || u.email?.split("@")[0] || "ฉัน", color: 160 }, callables, true, () => signOut(auth));
        if (!u.uid.startsWith("line:")) {
          be.lineLinkCode = async () => {
            const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => LINK_ALPHABET[b % LINK_ALPHABET.length]).join("");
            await update(ref(db, `users/${u.uid}`), { linkcode: code, linkcode_ts: Math.floor(Date.now() / 1000) });
            return code;
          };
        }
        setState({ step: "ready", be });
      });
      await auth.authStateReady();
      if (!auth.currentUser && sdk && c.liff && (sdk.isInClient() || sdk.isLoggedIn())) {
        const token = await lineToken(sdk, c.liff.loginUrl);
        if (token) await signInWithCustomToken(auth, token);
      }
    })().catch(() => setState({ step: "error", text: "เข้าสู่ระบบไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่" }));
    return () => off();
  }, []);

  const phone = liff?.isInClient() ?? false;
  if (state.step === "ready") return <AppRoot be={state.be} start={route} phone={phone} />;
  if (state.step === "loading") return <SignInFrame phone={phone}><div className={page + " items-center"}>กำลังเปิด…</div></SignInFrame>;
  if (state.step === "error") {
    return <SignInFrame phone={phone}><div className={page + " items-center text-center"} role="alert"><p>{state.text}</p><button onClick={() => location.reload()} className="min-h-12 rounded-full bg-white px-8 font-semibold text-[#12222e]">ลองใหม่</button></div></SignInFrame>;
  }
  const viaLine = async () => {
    try {
      const token = await lineToken(liff!, cfg!.liff!.loginUrl);
      if (token) await signInWithCustomToken(getAuth(), token);
    } catch { setErr("เข้าด้วย LINE ไม่สำเร็จ ลองใหม่อีกครั้ง"); }
  };
  return (
    <SignInFrame phone={phone}>
      <form className={page} onSubmit={(e) => { e.preventDefault(); setErr(null); signInWithEmailAndPassword(getAuth(), email.trim(), pw).catch(() => setErr("อีเมลหรือรหัสผ่านไม่ถูกต้อง")); }}>
        <h1 className="text-[26px] font-semibold">พัดลมฟอกอากาศ</h1>
        {liff && <button type="button" onClick={viaLine} className="min-h-12 rounded-full bg-[#06c755] text-[16px] font-semibold text-[#06210f]">เข้าสู่ระบบด้วย LINE</button>}
        <p className="text-[14px] text-ink-dim">หรือใช้อีเมลที่สมัครไว้</p>
        <input className={field} type="email" autoComplete="username" aria-label="อีเมล" placeholder="อีเมล" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={field} type="password" autoComplete="current-password" aria-label="รหัสผ่าน" placeholder="รหัสผ่าน" value={pw} onChange={(e) => setPw(e.target.value)} />
        {err && <p role="alert" className="text-[14px] text-danger">{err}</p>}
        <button className="min-h-12 rounded-full bg-white text-[16px] font-semibold text-[#12222e]">เข้าสู่ระบบ</button>
      </form>
    </SignInFrame>
  );
}

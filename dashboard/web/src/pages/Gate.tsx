import { useState, type FormEvent, type ReactNode } from "react";
import * as L from "../lib/logic.js";
import { useStore } from "../lib/hooks";
import { Btn, Card } from "../ui/kit";

export function errorText(e: any): string {
  const code = String(e?.code || e?.message || e);
  const map: Record<string, string> = {
    "auth/invalid-credential": "อีเมลหรือรหัสผ่านไม่ถูกต้อง", "auth/wrong-password": "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
    "auth/user-not-found": "ยังไม่มีบัญชีนี้ กดสมัครใหม่", "auth/email-already-in-use": "อีเมลนี้มีบัญชีแล้ว กดเข้าสู่ระบบ",
    "auth/weak-password": "รหัสผ่านต้องยาวอย่างน้อย 6 ตัว", "auth/too-many-requests": "ลองผิดหลายครั้ง รอสักครู่แล้วลองใหม่",
    PERMISSION_DENIED: "ไม่มีสิทธิ์",
  };
  for (const k in map) if (code.includes(k)) return map[k];
  return code;
}

const input = "min-h-11 w-full rounded-xl border border-line bg-raised px-3 text-text placeholder:text-muted/60";
const Centered = ({ children }: { children: ReactNode }) => <div className="mx-auto grid min-h-dvh max-w-md content-center gap-4 p-4">{children}</div>;

export function Login({ note }: { note?: string }) {
  const store = useStore();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(e: FormEvent<HTMLFormElement> | null, mode: "in" | "up", form: HTMLFormElement) {
    e?.preventDefault();
    if (!form.reportValidity()) return;
    const f = new FormData(form);
    setErr(""); setBusy(true);
    try {
      const email = String(f.get("email")).trim(), pw = String(f.get("password"));
      await (mode === "in" ? store.signIn(email, pw) : store.signUp(email, pw));
    } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  }
  return (
    <Centered>
      <Card title="เข้าสู่ระบบ">
        <form className="grid gap-3" onSubmit={(e) => run(e, "in", e.currentTarget)}>
          <label className="grid gap-1 text-sm text-muted">อีเมล<input name="email" type="email" autoComplete="username" required className={input} /></label>
          <label className="grid gap-1 text-sm text-muted">รหัสผ่าน<input name="password" type="password" autoComplete="current-password" minLength={6} required className={input} /></label>
          {(err || note) && <p role="alert" className="text-sm text-bad">{err || note}</p>}
          <div className="flex gap-2">
            <Btn type="submit" kind="primary" disabled={busy}>เข้าสู่ระบบ</Btn>
            <Btn type="button" disabled={busy} onClick={(e) => run(null, "up", e.currentTarget.form!)}>สมัครใหม่</Btn>
          </div>
        </form>
      </Card>
    </Centered>
  );
}

export function Claim({ uid, onClaimed, onCancel }: { uid: string; onClaimed: (id: string) => void; onCancel?: () => void }) {
  const store = useStore();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    const code = L.normalizeClaimCode(new FormData(e.currentTarget).get("code"));
    if (!code) return setErr("รหัสต้องมี 8 ตัวอักษร เช่น AB12-CD34");
    setBusy(true);
    try {
      const c = await store.get("claims/" + code);
      if (!c || !c.deviceId) throw new Error("ไม่พบรหัสนี้");
      if (c.used === true) throw new Error("รหัสนี้ถูกใช้ไปแล้ว");
      if (c.used !== false) throw new Error(`ค่า used ของรหัสนี้ใน Firebase เป็น ${JSON.stringify(c.used)} ต้องเป็น false (boolean ไม่มีเครื่องหมายคำพูด)`);
      await store.set(`users/${uid}/devices/${c.deviceId}`, { code });
      await store.update("claims/" + code, { used: true });
      onClaimed(c.deviceId);
    } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  }
  return (
    <Centered>
      <Card title="เพิ่มเครื่อง">
        <p className="mb-3 text-sm text-muted">ใส่รหัสบนสติกเกอร์ใต้เครื่อง เช่น AB12-CD34 รหัสใช้ได้ครั้งเดียว</p>
        <form className="grid gap-3" onSubmit={submit}>
          <label className="grid gap-1 text-sm text-muted">รหัสเครื่อง
            <input name="code" autoComplete="off" placeholder="AB12-CD34" required className={input + " num uppercase tracking-widest"} /></label>
          {err && <p role="alert" className="text-sm text-bad">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <Btn type="submit" kind="primary" disabled={busy}>เพิ่มเครื่อง</Btn>
            {onCancel && <Btn type="button" onClick={onCancel}>ยกเลิก</Btn>}
            <Btn type="button" onClick={() => store.signOut()}>ออกจากระบบ</Btn>
          </div>
        </form>
      </Card>
    </Centered>
  );
}

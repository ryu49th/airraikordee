import { useState } from "react";
import * as L from "../lib/logic.js";
import { useCmd, useNow, useStore } from "../lib/hooks";
import { Btn, Card, Note } from "../ui/kit";

export function CausePanel({ id, cause, uid }: { id: string; cause: any; uid?: string }) {
  const store = useStore();
  const survey = useCmd(id, uid);
  const now = useNow();
  const [answered, setAnswered] = useState<number | null>(null);
  const [fixing, setFixing] = useState(false);
  const [trueCause, setTrueCause] = useState("window_open");
  const [err, setErr] = useState("");
  const done = cause && answered === cause.ts;
  async function send(correct: boolean, t?: string) {
    try {
      await store.push(`devices/${id}/feedback`, L.feedbackRecord(cause, correct, t));
      setAnswered(cause.ts); setFixing(false); setErr("");
    } catch (e) { setErr("ส่งไม่สำเร็จ: " + String((e as any)?.message ?? e)); }
  }
  const src = cause?.source === "cloud" ? "AI บนคลาวด์" : cause?.source === "rules" ? "กฎในเครื่อง" : "";
  return (
    <Card title="สาเหตุฝุ่นล่าสุด">
      {!cause ? <Note>ยังไม่มีผล</Note> : (
        <>
          <p className="text-lg font-semibold">{L.causeLabel(cause.cause)}
            {L.isNum(cause.confidence) && <span className="ml-2 text-sm font-normal text-muted">มั่นใจ {Math.round(cause.confidence * 100)}%</span>}
          </p>
          {cause.advice_th && <p className="mt-1 text-sm">{cause.advice_th}</p>}
          <Note>{(src ? `วิเคราะห์โดย ${src} · ` : "") + L.ageText(cause.ts, now)}</Note>
          {done ? <p className="mt-3 text-sm text-ok">ขอบคุณ ส่งความเห็นแล้ว</p> : fixing ? (
            <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(false, trueCause); }}>
              <label className="grid gap-1 text-sm text-muted">สาเหตุจริงคือ
                <select value={trueCause} onChange={(e) => setTrueCause(e.target.value)} className="min-h-11 rounded-xl border border-line bg-raised px-3 text-text">
                  {Object.entries(L.CAUSES).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}
                </select>
              </label>
              <Btn type="submit" kind="primary">ส่ง</Btn>
            </form>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <Btn onClick={() => send(true)}>ใช่</Btn>
              <Btn onClick={() => setFixing(true)}>ไม่ใช่สาเหตุนี้</Btn>
            </div>
          )}
          {err && <p role="alert" className="mt-2 text-sm text-bad">{err}</p>}
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line/60 pt-3">
        <Btn disabled={survey.st.phase === "sending" || survey.st.phase === "waiting"} onClick={() => survey.send("survey_now", L.uiCmdRecord, L.UI_CMD_TIMEOUT_S)}>หาสาเหตุตอนนี้</Btn>
        <span role="status" className="text-sm text-muted">{survey.st.text}</span>
      </div>
    </Card>
  );
}

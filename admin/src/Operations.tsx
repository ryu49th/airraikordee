import { Copy, Download, Printer, QrCode, X } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { explain } from './backend'
import { accountPhrase, budgetNames, download, limitNames, registrationUrl, unlinkPhrase } from './logic'
import type { Account, Budget, BudgetName, Claim, Device, Mutation, MutationResult, Provisioned, UserLimit } from './types'

export type Operation =
  | { type: 'provision' }
  | { type: 'createClaim' | 'cap' | 'unlinkAll' | 'deviceAuth' | 'deviceReset'; device: Device }
  | { type: 'unlink'; device: Device; account: Account; members: Account[] }
  | { type: 'account'; account: Account }
  | { type: 'resetLimit'; account: Account; limit: UserLimit }
  | { type: 'resetBudget' | 'setBudget'; name: BudgetName; budget: Budget }
  | { type: 'label'; deviceId: string; code: string }
  | { type: 'revokeClaim'; claim: Claim }

const titles = {
  provision: 'ออกเครื่องใหม่',
  createClaim: 'สร้างรหัสลงทะเบียน',
  cap: 'จำกัดจำนวนผู้ใช้',
  unlink: 'ปลดการผูกบัญชี',
  unlinkAll: 'ปลดทุกบัญชี',
  revokeClaim: 'ยกเลิกรหัส',
  account: 'สถานะบัญชี',
  deviceAuth: 'การเชื่อมต่อเครื่อง',
  deviceReset: 'ออกรหัสผ่านเครื่องใหม่',
  label: 'สติกเกอร์ลงทะเบียน',
  resetLimit: 'รีเซ็ตขีดจำกัดของบัญชี',
  resetBudget: 'รีเซ็ตตัวนับของระบบ',
  setBudget: 'ตั้งเพดานของระบบ',
}

function Dialog({ title, close, busy, children }: { title: string; close: () => void; busy: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className="operation surface" ref={ref} aria-labelledby={heading} onCancel={(event) => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <header><h2 id={heading}>{title}</h2><button type="button" className="icon-button" aria-label="ปิด" disabled={busy} onClick={close}><X size={19} /></button></header>
    {children}
  </dialog>
}

const receiptKey = (scope: string) => 'admin-provision-request:' + scope
function requestId(scope: string) {
  const key = receiptKey(scope)
  const previous = sessionStorage.getItem(key)
  if (previous) return previous
  const value = crypto.randomUUID()
  sessionStorage.setItem(key, value)
  return value
}

export function OperationDialog({ operation, close, mutate, scope, offline, completed }: {
  operation: Operation
  close: () => void
  mutate: (input: Mutation) => Promise<MutationResult>
  scope: string
  offline: boolean
  completed: (result: MutationResult, operation: Operation) => void
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [result, setResult] = useState<Provisioned | null>(null)
  const [typed, setTyped] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const { type } = operation
  const device = 'device' in operation ? operation.device : undefined
  const disabling = type === 'deviceAuth' && !operation.device.disabled
  const deviceSecret = type === 'deviceReset'
  const unlinking = type === 'unlink' || type === 'unlinkAll'
  const risk = disabling || deviceSecret || (unlinking && Boolean(device?.protected))
  const last = type === 'unlink' && operation.device.memberUids.length === 1
  const transferring = type === 'unlink' && !last && operation.device.ownerUid === operation.account.uid
  const expected = operation.type === 'unlinkAll' ? 'release ' + operation.device.id
    : operation.type === 'unlink' ? unlinkPhrase(operation.device)
    : disabling || deviceSecret ? device!.id
    : operation.type === 'account' && !operation.account.disabled ? accountPhrase(operation.account)
    : operation.type === 'resetBudget' ? 'reset ' + operation.name : null
  const destructive = disabling || deviceSecret || unlinking || type === 'revokeClaim' || type === 'resetBudget' ||
    (type === 'account' && !operation.account.disabled)
  const warning = deviceSecret ? 'เครื่องจริงจะเชื่อมต่อระบบไม่ได้เมื่อเซสชันหมดอายุ จนกว่าจะใส่รหัสผ่านใหม่'
    : disabling ? 'การระงับจะตัดการเชื่อมต่อของเครื่องจริงเมื่อเซสชันหมดอายุ'
    : 'เครื่องนี้ใช้งานจริง บัญชีที่ปลดจะดูค่า สั่งงาน และรับแจ้งเตือนของเครื่องไม่ได้'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || offline || (expected && typed !== expected) || (risk && !acknowledged)) return
    const fields = new FormData(event.currentTarget)
    setFailure('')
    setBusy(true)
    try {
      let input: Mutation
      switch (operation.type) {
        case 'provision': input = { action: operation.type, requestId: requestId(scope) }; break
        case 'createClaim': input = { action: operation.type, deviceId: operation.device.id,
          note: String(fields.get('note') || ''), days: fields.get('days') ? Number(fields.get('days')) : null }; break
        case 'cap': input = { action: operation.type, deviceId: operation.device.id, cap: Number(fields.get('cap')) }; break
        case 'unlink': input = { action: operation.type, deviceId: operation.device.id, uid: operation.account.uid,
          confirmation: typed, acknowledged, ...(transferring ? { nextUid: String(fields.get('nextUid') || '') } : {}) }; break
        case 'unlinkAll': input = { action: operation.type, deviceId: operation.device.id, confirmation: typed, acknowledged }; break
        case 'resetLimit': input = { action: 'resetUserLimit', uid: operation.account.uid, limit: operation.limit }; break
        case 'resetBudget': input = { action: operation.type, budget: operation.name, confirmation: typed }; break
        case 'setBudget': input = { action: operation.type, budget: operation.name,
          cap: Number(fields.get('cap')), ...(fields.has('dailyCap') && { dailyCap: Number(fields.get('dailyCap')) }) }; break
        case 'revokeClaim': input = { action: operation.type, deviceId: operation.claim.deviceId, code: operation.claim.code }; break
        case 'account': input = { action: operation.type, uid: operation.account.uid, disabled: !operation.account.disabled, confirmation: typed }; break
        case 'deviceAuth': input = { action: operation.type, deviceId: operation.device.id, disabled: !operation.device.disabled,
          confirmation: typed, acknowledged }; break
        case 'deviceReset': input = { action: operation.type, deviceId: operation.device.id, confirmation: typed, acknowledged }; break
        case 'label': return
      }
      const response = await mutate(input)
      if (type === 'provision') sessionStorage.removeItem(receiptKey(scope))
      completed(response, operation)
      if ('deviceId' in response) setResult(response)
      else if ('code' in response && device) setResult({ deviceId: device.id, code: response.code })
      else close()
    } catch (failure) {
      setFailure(explain(failure))
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title={titles[type]} close={close} busy={busy}>
    {result ? <Receipt result={result} provisioning={type === 'provision'} /> : operation.type === 'label'
      ? <Sticker deviceId={operation.deviceId} code={operation.code} />
      : <form className="operation-body" onSubmit={submit}>
        {device && <p className="mono">{device.id}</p>}
        {type === 'provision' && <p>ระบบจะออก ID เครื่อง รหัสผ่านสำหรับ Jetson และรหัสลงทะเบียน</p>}
        {type === 'createClaim' && <>
          <label>หมายเหตุ<input name="note" maxLength={120} placeholder="ระบุว่าจะส่งรหัสให้ใคร" /></label>
          <label>หมดอายุใน (วัน) เว้นว่าง = ไม่หมดอายุ<input name="days" type="number" min="1" max="365" /></label>
        </>}
        {type === 'cap' && <label>จำนวนบัญชีสูงสุด<input name="cap" type="number" min={Math.max(1, operation.device.memberUids.length)} max="100" defaultValue={operation.device.cap} required /></label>}
        {type === 'revokeClaim' && <p>ยกเลิก <strong className="mono">{operation.claim.code}</strong> สำหรับเครื่อง {operation.claim.deviceId}</p>}
        {type === 'unlink' && <p>ปลด {operation.account.name || operation.account.email || operation.account.uid} จากเครื่องนี้</p>}
        {transferring && operation.type === 'unlink' && <label>ผู้ดูแลเครื่องคนใหม่<select name="nextUid" defaultValue="" required>
          <option value="" disabled>เลือกบัญชี</option>
          {operation.members.filter((member) => member.uid !== operation.account.uid).map((member) =>
            <option key={member.uid} value={member.uid}>{member.name || member.email || member.uid}</option>)}
        </select></label>}
        {type === 'unlinkAll' && <p>ปลดบัญชีที่ผูกไว้ทั้งหมด {operation.device.memberUids.length} บัญชี</p>}
        {type === 'account' && <p>{operation.account.disabled ? 'เปิดใช้' : 'ระงับ'}บัญชี {operation.account.email || operation.account.name || operation.account.uid}</p>}
        {type === 'deviceAuth' && operation.device.disabled && <p>เปิดให้เครื่องเชื่อมต่อระบบอีกครั้ง</p>}
        {operation.type === 'resetLimit' && <p>รีเซ็ต {limitNames[operation.limit]} ของ {accountPhrase(operation.account)}</p>}
        {(operation.type === 'resetBudget' || operation.type === 'setBudget') && <p>{budgetNames[operation.name]} · ตอนนี้ {operation.budget.count}</p>}
        {type === 'resetBudget' && <p className="muted">ล้างเฉพาะตัวนับของระบบนี้ ไม่ได้เพิ่มโควตาจาก Google หรือ LINE</p>}
        {operation.type === 'setBudget' && <>
          <label>{operation.name === 'line' ? 'เพดานรายเดือน' : 'เพดานรายวัน'}<input name="cap" type="number" min="0" max="1000000" defaultValue={operation.budget.cap ?? ''} required /></label>
          {operation.budget.daily && <label>เพดานรายวัน<input name="dailyCap" type="number" min="0" max="1000000"
            defaultValue={operation.budget.daily.cap} required /></label>}
        </>}
        {risk && <div className="risk">
          <p>{warning}</p>
          <label className="checkbox"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} required /> รับทราบผลต่อเครื่องจริง</label>
        </div>}
        {expected && <label>พิมพ์ <code>{expected}</code> เพื่อยืนยัน<input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} required /></label>}
        {failure && <p className="error" role="alert">{failure}</p>}
        {offline && <p className="error" role="status">ออฟไลน์</p>}
        <footer><button type="button" className="secondary" disabled={busy} onClick={close}>ยกเลิก</button>
          <button type="submit" className={destructive ? 'danger' : 'primary'} disabled={busy || offline || Boolean(expected && expected !== typed) || (risk && !acknowledged)}>
            {busy ? 'กำลังบันทึก…' : type === 'deviceAuth' ? (disabling ? 'ระงับเครื่อง' : 'เปิดใช้เครื่อง')
              : type === 'account' ? (operation.account.disabled ? 'เปิดใช้บัญชี' : 'ระงับบัญชี') : 'ยืนยัน'}
          </button>
        </footer>
      </form>}
  </Dialog>
}

function Receipt({ result, provisioning }: { result: Provisioned; provisioning: boolean }) {
  const [copyMessage, setCopyMessage] = useState('')
  const env = result.password ? `DEVICE_ID=${result.deviceId}\nDEVICE_PASSWORD=${result.password}\n` : null

  async function copy() {
    if (!env) return
    try {
      await navigator.clipboard.writeText(env)
      setCopyMessage('คัดลอกแล้ว')
    } catch {
      setCopyMessage('คัดลอกไม่ได้ ใช้ดาวน์โหลด .env')
    }
  }

  return <div className="receipt">
    {env && <section className="operation-body">
      <h3>ตั้งค่า Jetson</h3>
      <p className="risk">แสดงรหัสผ่านครั้งเดียว บันทึกก่อนปิดหน้าต่าง</p>
      <pre className="credentials">{env}</pre>
      <div className="action-row">
        <button type="button" className="secondary" onClick={copy}><Copy size={16} /> คัดลอก .env</button>
        <button type="button" className="secondary" onClick={() => download(result.deviceId + '.env', new Blob([env], { type: 'text/plain' }))}><Download size={16} /> ดาวน์โหลด .env</button>
      </div>
      <p role="status">{copyMessage}</p>
    </section>}
    {!env && provisioning && <p className="risk receipt-note">ออกเครื่องแล้ว หากยังไม่ได้บันทึกรหัสผ่าน ให้ออกรหัสผ่านใหม่จากหน้ารายละเอียดเครื่อง</p>}
    {result.code && <Sticker deviceId={result.deviceId} code={result.code} />}
  </div>
}

function Sticker({ deviceId, code }: { deviceId: string; code: string }) {
  const [art, setArt] = useState<{ png: string; svg: string }>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const url = registrationUrl(code)
    Promise.all([QRCode.toDataURL(url, { width: 512, margin: 4, errorCorrectionLevel: 'M' }),
      QRCode.toString(url, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' })])
      .then(([png, svg]) => { if (active) setArt({ png, svg }) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [code])

  return <section className="operation-body sticker-section" aria-label="สติกเกอร์ลงทะเบียน">
    <div className="sticker">
      {art ? <img src={art.png} alt="QR ลงทะเบียนผ่าน LINE" /> : <QrCode size={52} />}
      <div><small>AirRaiKorDee</small><strong>{code}</strong><span>{deviceId}</span></div>
    </div>
    {error && <p role="alert" className="error">สร้าง QR ไม่สำเร็จ</p>}
    <div className="action-row">
      <button type="button" className="secondary" disabled={!art} onClick={() => window.print()}><Printer size={16} /> พิมพ์ 50 × 30 มม.</button>
      {art && <a className="secondary" href={art.png} download={code + '.png'}><Download size={16} /> PNG</a>}
      <button type="button" className="secondary" disabled={!art} onClick={() => art && download(code + '.svg', new Blob([art.svg], { type: 'image/svg+xml' }))}><Download size={16} /> SVG</button>
    </div>
  </section>
}

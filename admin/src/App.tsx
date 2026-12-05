import { useEffect, useRef, useState, type ReactNode, type MouseEvent } from 'react'
import {
  Activity, ArrowRight, ClipboardList, Boxes, Check, ChevronRight, CircleOff, Download, Fan, Gauge, KeyRound, LockKeyhole,
  LogOut, Plus, QrCode, Radio, RefreshCw, Search, Settings2, Shield, Unlink, Users, X,
} from 'lucide-react'
import { age, auditActions, budgetNames, date, claimCsv, claimStatus, download, filterAccounts, filterDevices, limitNames, status, statusLabels, type Filter } from './logic'
import { OperationDialog, type Operation } from './Operations'
import type { Account, BudgetName, Claim, Device, Mutation, MutationResult, Snapshot, UserLimit } from './types'

type Page = 'devices' | 'accounts' | 'quota' | 'audit'
type DetailTab = 'members' | 'claims' | 'settings'
const headings = { devices: 'เครื่องทั้งหมด', accounts: 'บัญชีผู้ใช้', quota: 'โควตาของระบบ', audit: 'ประวัติการใช้งาน' }
const summaries = { devices: 'ติดตามสถานะ จัดการรหัสและผู้ใช้ของแต่ละเครื่อง', accounts: 'ค้นหาบัญชีและดูเครื่องที่ผูกไว้', quota: 'ตัวนับและเพดานที่ระบบนี้ตั้งเอง', audit: 'ใคร ทำอะไร เมื่อไร (รายการล่าสุด)' }
const providerNames: Record<string, string> = { password: 'อีเมลและรหัสผ่าน', 'google.com': 'Google' }
const filters: { id: Filter; label: string; icon: typeof Boxes }[] = [
  { id: 'all', label: 'เครื่องทั้งหมด', icon: Boxes },
  { id: 'online', label: 'ออนไลน์', icon: Radio },
  { id: 'offline', label: 'ไม่ออนไลน์', icon: CircleOff },
  { id: 'unclaimed', label: 'ยังไม่ผูก', icon: KeyRound },
]

type Props = {
  snapshot: Snapshot
  demo?: boolean
  offline: boolean
  warning?: string
  scope: string
  refresh: () => void
  logout?: () => void
  mutate: (input: Mutation) => Promise<MutationResult>
}

export function App({ snapshot, demo, offline, warning, scope, refresh, logout, mutate }: Props) {
  const [page, setPage] = useState<Page>('devices')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selection, setSelection] = useState<string | null>(null)
  const [tab, setTab] = useState<DetailTab>('members')
  const [operation, setOperation] = useState<Operation | null>(null)
  const [notice, setNotice] = useState('')
  const [toggling, setToggling] = useState<BudgetName | null>(null)
  const [toggleError, setToggleError] = useState('')
  const detailRef = useRef<HTMLElement>(null)
  const detailTrigger = useRef<HTMLElement | null>(null)
  // Status and ages are judged at load time, since the list is not refreshed continuously.
  const now = snapshot.at
  const devices = filterDevices(snapshot.devices, query, filter, now)
  const accounts = filterAccounts(snapshot.accounts, query)
  const activeDevice = devices.find((device) => device.id === selection) ?? (selection === null ? devices[0] : undefined)
  const activeAccount = accounts.find((account) => account.uid === selection)
  const [phoneDetail, setPhoneDetail] = useState(false)

  useEffect(() => {
    if (phoneDetail && window.matchMedia('(max-width: 860px)').matches) detailRef.current?.focus()
  }, [phoneDetail, selection])

  function navigate(next: Page) {
    setPage(next)
    setSelection(null)
    setQuery('')
    setPhoneDetail(false)
  }

  function select(id: string) {
    detailTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSelection(id)
    setTab('members')
    setPhoneDetail(true)
  }

  function closeDetail() {
    setSelection('')
    setPhoneDetail(false)
    detailTrigger.current?.focus()
  }

  function openDevice(id: string) {
    navigate('devices')
    setFilter('all')
    select(id)
  }

  function completed(result: MutationResult, item: Operation) {
    setNotice('บันทึกแล้ว')
    if (item.type === 'provision' && 'deviceId' in result) openDevice(result.deviceId)
    if (item.type === 'createClaim') setTab('claims')
  }

  async function toggleBudget(name: BudgetName, enabled: boolean) {
    setToggling(name)
    setToggleError('')
    setNotice('')
    try {
      await mutate({ action: 'toggleBudget', budget: name, enabled })
      setNotice('บันทึกแล้ว')
    } catch (error) {
      setToggleError(error instanceof Error ? error.message : 'บันทึกไม่สำเร็จ')
    } finally {
      setToggling(null)
    }
  }

  return (
    <div className="app">
      <aside className="rail">
        <div className="brand"><span className="brand-mark"><Fan size={22} /></span><div><strong>AirRaiKorDee</strong><small>พัดลมฟอกอากาศ</small></div></div>
        <nav aria-label="เมนูหลัก">
          <button type="button" aria-current={page === 'devices' ? 'page' : undefined} onClick={() => navigate('devices')}><Boxes size={18} /> เครื่อง <ChevronRight size={15} /></button>
          <button type="button" aria-current={page === 'accounts' ? 'page' : undefined} onClick={() => navigate('accounts')}><Users size={18} /> ผู้ใช้ <ChevronRight size={15} /></button>
          <button type="button" aria-current={page === 'quota' ? 'page' : undefined} onClick={() => navigate('quota')}><Gauge size={18} /> โควตา <ChevronRight size={15} /></button>
          <button type="button" aria-current={page === 'audit' ? 'page' : undefined} onClick={() => navigate('audit')}><ClipboardList size={18} /> ประวัติ <ChevronRight size={15} /></button>
        </nav>
      </aside>

      <main className="main">
        <header className="banner"><span><Shield size={15} /> จัดการระบบ</span><div className="action-row">
          <small>ข้อมูล ณ {date(snapshot.at)}</small>
          {demo && <span className="environment"><span className="dot" /> โหมดสาธิต</span>}
          <button className="icon-button" aria-label="รีเฟรช" title="รีเฟรช" onClick={refresh} disabled={offline}><RefreshCw size={16} /></button>
          {logout && <button className="icon-button" aria-label="ออกจากระบบ" title="ออกจากระบบ" onClick={logout}><LogOut size={16} /></button>}
        </div></header>
        <div className="content">
          {(offline || warning) && <p className="inline-warning" role="status">{offline ? 'ออฟไลน์ · แสดงข้อมูลล่าสุดที่โหลดไว้' : warning}</p>}
          <p className="sr-only" role="status">{notice}</p>
          <div className="page-heading">
            <div><h1>{headings[page]}</h1><p>{summaries[page]}</p></div>
            {page === 'devices' && <button type="button" className="primary" disabled={offline} onClick={() => setOperation({ type: 'provision' })}><Plus size={18} /> ออกเครื่องใหม่</button>}
          </div>
          {page === 'devices' && <section className="metrics" aria-label="กรองเครื่อง">
            {filters.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setSelection(null); setPhoneDetail(false) }}>
              <span className="metric-name"><Icon size={16} />{label}</span>
              <strong>{filterDevices(snapshot.devices, '', id, now).length}</strong>
            </button>)}
          </section>}
          {page === 'quota' && <Quota budgets={snapshot.budgets} open={setOperation} offline={offline} toggle={toggleBudget} toggling={toggling} error={toggleError} />}
          {page === 'audit' && <AuditList entries={snapshot.audit} />}
          {page !== 'quota' && page !== 'audit' && <div className="workspace">
            <section className="inventory surface" aria-label={page === 'devices' ? 'รายการเครื่อง' : 'รายการผู้ใช้'}>
              <div className="inventory-head">
                <div><h2>{page === 'devices' ? 'รายการเครื่อง' : 'รายการผู้ใช้'}</h2><small>{page === 'devices' ? devices.length + ' เครื่อง' : accounts.length + ' บัญชี'}</small></div>
                <label className="search"><Search size={17} /><input value={query} onChange={(event) => { setQuery(event.target.value); setSelection(null); setPhoneDetail(false) }} placeholder={page === 'devices' ? 'ค้นหา ID เครื่อง' : 'ค้นหาชื่อ อีเมล LINE หรือ ID เครื่อง'} aria-label={page === 'devices' ? 'ค้นหา ID เครื่อง' : 'ค้นหาชื่อ อีเมล LINE หรือ ID เครื่อง'} /></label>
              </div>
              {page === 'devices'
                ? <DeviceTable devices={devices} selected={activeDevice?.id} select={select} now={now} />
                : <AccountTable accounts={accounts} selected={activeAccount?.uid} select={select} />}
            </section>
            {page === 'devices' && activeDevice && <aside className={`detail surface ${phoneDetail ? 'detail-open' : ''}`} aria-label="รายละเอียดเครื่อง" ref={detailRef} tabIndex={-1}>
              <DetailHeading title={activeDevice.id} close={closeDetail}>
                <Status device={activeDevice} now={now} />
                {activeDevice.protected && <span className="pill"><LockKeyhole size={12} /> เครื่องสำคัญ</span>}
              </DetailHeading>
              <dl className="facts">
                <div><dt>สัญญาณล่าสุด</dt><dd title={date(activeDevice.lastSeen)}>{age(activeDevice.lastSeen, now)}</dd></div>
                <div><dt>การผูกเครื่อง</dt><dd>{activeDevice.memberUids.length ? 'ผูกแล้ว' : 'ยังไม่ผูก'}</dd></div>
              </dl>
              <div className="detail-tabs" role="group" aria-label="ข้อมูลเครื่อง">
                <button type="button" aria-pressed={tab === 'members'} onClick={() => setTab('members')}><Users size={16} /> ผู้ใช้ <span>{activeDevice.memberUids.length}</span></button>
                <button type="button" aria-pressed={tab === 'claims'} onClick={() => setTab('claims')}><KeyRound size={16} /> รหัส</button>
                <button type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}><Settings2 size={16} /> ตั้งค่า</button>
              </div>
              {tab === 'members' && <DeviceMembers device={activeDevice} accounts={snapshot.accounts} open={setOperation} offline={offline} />}
              {tab === 'claims' && <ClaimList device={activeDevice} claims={snapshot.claims.filter((claim) => claim.deviceId === activeDevice.id)} open={setOperation} offline={offline} />}
              {tab === 'settings' && <div className="detail-body settings">
                <button className="secondary" disabled={offline} onClick={() => setOperation({ type: 'cap', device: activeDevice })}>จำกัดผู้ใช้ · {activeDevice.cap}</button>
                {(activeDevice.disabled || !activeDevice.protected) && <button className="secondary" disabled={offline} onClick={() => setOperation({ type: 'deviceAuth', device: activeDevice })}>{activeDevice.disabled ? 'เปิดใช้เครื่อง' : 'ระงับเครื่อง'}</button>}
                {!activeDevice.protected && <button className="secondary" disabled={offline} onClick={() => setOperation({ type: 'deviceReset', device: activeDevice })}>ออกรหัสผ่านเครื่องใหม่</button>}
                {activeDevice.protected && <p className="muted">เครื่องนี้ได้รับการป้องกัน จึงระงับหรือออกรหัสผ่านใหม่จากที่นี่ไม่ได้</p>}
                <button className="danger" disabled={offline || !activeDevice.memberUids.length} onClick={() => setOperation({ type: 'unlinkAll', device: activeDevice })}>ปลดทุกบัญชี</button>
              </div>}
            </aside>}
            {page === 'accounts' && activeAccount && <aside className={`detail surface ${phoneDetail ? 'detail-open' : ''}`} aria-label="รายละเอียดบัญชี" ref={detailRef} tabIndex={-1}>
              <DetailHeading title={activeAccount.name || activeAccount.email || activeAccount.uid} close={closeDetail}>
                <span className="pill">{activeAccount.disabled ? 'ระงับแล้ว' : 'เปิดใช้งาน'}</span>
              </DetailHeading>
              <dl className="facts">
                <div><dt>อีเมล</dt><dd>{activeAccount.email ?? '—'}</dd></div>
                <div><dt>LINE</dt><dd>{activeAccount.lineId ?? 'ยังไม่เชื่อม'}</dd></div>
                <div><dt>วิธีเข้าสู่ระบบ</dt><dd>{activeAccount.providers.map((id) => providerNames[id] ?? id).join(', ') || '—'}</dd></div>
                <div><dt>เข้าสู่ระบบล่าสุด</dt><dd>{date(activeAccount.lastSignInAt)}</dd></div>
              </dl>
              <div className="detail-body">
                <div className="subhead"><h3>เครื่องที่ผูก</h3><button className="secondary" disabled={offline || activeAccount.uid === scope} onClick={() => setOperation({ type: 'account', account: activeAccount })}>{activeAccount.disabled ? 'เปิดใช้บัญชี' : 'ระงับบัญชี'}</button></div>
                {activeAccount.links.length === 0 && <p className="muted">ยังไม่มีเครื่องที่ผูก</p>}
                {activeAccount.links.map((link) => <div className="entry" key={link.deviceId}>
                  <div><strong className="mono">{link.deviceId}</strong><small>{link.code ?? '—'} · {date(link.claimedAt)}</small></div>
                  <button type="button" className="icon-button" onClick={() => openDevice(link.deviceId)} aria-label={`เปิด ${link.deviceId}`}><ArrowRight size={18} /></button>
                </div>)}
                <Limits account={activeAccount} open={setOperation} offline={offline} />
              </div>
            </aside>}
          </div>}
        </div>
      </main>
      {operation && <OperationDialog operation={operation} scope={scope} offline={offline} close={() => setOperation(null)} mutate={mutate} completed={completed} />}
    </div>
  )
}

function AuditList({ entries }: { entries: Snapshot['audit'] }) {
  if (!entries.length) return <div className="empty surface"><ClipboardList size={24} /><p>ยังไม่มีรายการ</p></div>
  return <section className="surface audit" aria-label="ประวัติการใช้งาน"><ul>{entries.map((entry) => <li key={entry.id} className="entry">
    <div>
      <strong>{auditActions[entry.action] ?? entry.action}{entry.status === 'failed' && ' (ไม่สำเร็จ)'}</strong>
      <small className="mono">{entry.target}</small>
      <small>{entry.by ? <b>{entry.by}</b> : null}{entry.by ? ' · ' : ''}{entry.who ?? entry.uid}</small>
    </div>
    <time className="muted" dateTime={entry.ts ? new Date(entry.ts).toISOString() : undefined}>{date(entry.ts)}</time>
  </li>)}</ul></section>
}

export function Status({ device, now }: { device: Device; now: number }) {
  const state = status(device, now)
  return <span className={`pill status-${state}`}><span className="dot" />{statusLabels[state]}</span>
}

// the name button stays the keyboard and screen reader target; its own click must not select twice
const rowClick = (pick: () => void) => (event: MouseEvent) => {
  if (!(event.target as Element).closest('button, a, input, select, textarea, label')) pick()
}

function DeviceTable({ devices, selected, select, now }: { devices: Device[]; selected?: string; select: (id: string) => void; now: number }) {
  if (!devices.length) return <div className="empty"><Boxes size={24} /><p>ไม่พบเครื่อง</p></div>
  return <div className="table-scroll"><table className="device-table">
    <thead><tr><th scope="col">ID เครื่อง</th><th scope="col">สถานะ</th><th scope="col">สัญญาณล่าสุด</th><th scope="col">การผูก</th><th scope="col" className="end">ผู้ใช้</th></tr></thead>
    <tbody>{devices.map((device) => <tr key={device.id} className={selected === device.id ? 'selected' : ''} onClick={rowClick(() => select(device.id))}>
      <td><button type="button" className="row-button" onClick={() => select(device.id)} aria-pressed={selected === device.id}><span className="unit-icon"><Fan size={17} /></span><strong className="mono">{device.id}</strong></button><small className="mobile-seen">{age(device.lastSeen, now)}</small></td>
      <td><Status device={device} now={now} /></td>
      <td className="muted">{age(device.lastSeen, now)}</td>
      <td>{device.memberUids.length ? 'ผูกแล้ว' : <span className="muted">ยังไม่ผูก</span>}</td>
      <td className="end">{device.memberUids.length}/{device.cap}</td>
    </tr>)}</tbody>
  </table></div>
}

function AccountTable({ accounts, selected, select }: { accounts: Account[]; selected?: string; select: (id: string) => void }) {
  if (!accounts.length) return <div className="empty"><Users size={24} /><p>ไม่พบบัญชี</p></div>
  return <div className="table-scroll"><table className="account-table">
    <thead><tr><th scope="col">บัญชี</th><th scope="col">LINE</th><th scope="col">สถานะ</th><th scope="col" className="end">เครื่อง</th></tr></thead>
    <tbody>{accounts.map((account) => <tr key={account.uid} className={selected === account.uid ? 'selected' : ''} onClick={rowClick(() => select(account.uid))}>
      <td><button type="button" className="row-button account-row" onClick={() => select(account.uid)} aria-pressed={selected === account.uid}><strong>{account.name || account.email || account.uid}</strong><small>{account.email}</small></button></td>
      <td>{account.lineId ? 'เชื่อมแล้ว' : '—'}</td><td>{account.disabled ? 'ระงับแล้ว' : 'เปิดใช้งาน'}</td><td className="end">{account.links.length}</td>
    </tr>)}</tbody>
  </table></div>
}

function DetailHeading({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  return <header className="detail-heading">
    <div className="detail-kicker"><span><Activity size={15} /> รายละเอียด</span><button type="button" className="icon-button" onClick={close} aria-label="ปิดรายละเอียด"><X size={18} /></button></div>
    <h2>{title}</h2>
    <div className="pill-line">{children}</div>
  </header>
}

type OpenOperation = (item: Operation) => void

function DeviceMembers({ device, accounts, open, offline }: { device: Device; accounts: Account[]; open: OpenOperation; offline: boolean }) {
  const members = device.memberUids.map((uid) => accounts.find((item) => item.uid === uid) ??
    { uid, name: null, email: null, lineId: null, disabled: false, providers: [], lastSignInAt: null,
      limits: { ai: null, claim: { used: 0, max: 10 }, leave: { used: 0, max: 10 } }, links: [] })
  return <div className="detail-body">
    <div className="subhead"><h3>ผู้ใช้ที่ผูกไว้</h3><span className="muted">{device.memberUids.length} / {device.cap} บัญชี</span></div>
    {!members.length && <p className="muted">ยังไม่มีผู้ใช้ที่ผูกกับเครื่องนี้</p>}
    {members.map((account) => {
      const title = account.name || account.email || account.uid
      const link = account.links.find((item) => item.deviceId === device.id)
      return <div className="entry member" key={account.uid}>
        <span className="avatar" aria-hidden="true">{title.slice(0, 1)}</span>
        <div><strong>{title}</strong> {device.ownerUid === account.uid && <span className="pill">ผู้ดูแล</span>}<small>{account.email ?? account.uid}</small><small>{link?.code ?? '—'} · {date(link?.claimedAt ?? null)}</small></div>
        {account.lineId && <span className="line-tag" aria-label="เชื่อม LINE แล้ว"><Check size={12} /> LINE</span>}
        <button className="icon-button" aria-label={`ปลด ${title}`} title="ปลดการผูก" disabled={offline} onClick={() => open({ type: 'unlink', device, account, members })}><Unlink size={15} /></button>
      </div>
    })}
    <button type="button" className="secondary wide" disabled={offline} onClick={() => open({ type: 'createClaim', device })}><Plus size={16} /> เพิ่มผู้ใช้ด้วยรหัส</button>
  </div>
}

function ClaimList({ device, claims, open, offline }: { device: Device; claims: Claim[]; open: OpenOperation; offline: boolean }) {
  function exportCsv() {
    download(device.id + '-claims.csv', new Blob([claimCsv(claims)], { type: 'text/csv;charset=utf-8' }))
  }
  return <div className="detail-body">
    <div className="subhead"><h3>รหัสลงทะเบียน</h3><button className="secondary" onClick={exportCsv} disabled={!claims.length}><Download size={14} /> CSV</button></div>
    {!claims.length && <p className="muted">ยังไม่มีรหัสลงทะเบียน</p>}
    {claims.map((claim) => <div className="entry claim-entry" key={claim.code}>
      <div><strong className="mono">{claim.code}</strong> <span className="pill">{claimStatus(claim)}</span>
        <small>{age(claim.createdAt)}{claim.note ? ' · ' + claim.note : ''}</small>
        {claim.claimId && <small>อ้างอิง <span className="mono">{claim.claimId.slice(0, 8)}</span></small>}
        {claim.expiresAt && <small>หมดอายุ {date(claim.expiresAt)}</small>}
      </div>
      {!claim.used && <>
        <button className="icon-button" aria-label={`ดู QR ของ ${claim.code}`} title="ดู QR" onClick={() => open({ type: 'label', deviceId: device.id, code: claim.code })}><QrCode size={17} /></button>
        <button className="icon-button" aria-label={`ยกเลิก ${claim.code}`} title="ยกเลิกรหัส" disabled={offline} onClick={() => open({ type: 'revokeClaim', claim })}><X size={16} /></button>
      </>}
    </div>)}
    <button type="button" className="secondary wide" disabled={offline} onClick={() => open({ type: 'createClaim', device })}><Plus size={16} /> สร้างรหัส</button>
  </div>
}

function Limits({ account, open, offline }: { account: Account; open: OpenOperation; offline: boolean }) {
  return <section className="limits" aria-label="ขีดจำกัดของบัญชี">
    <h3>ขีดจำกัดของบัญชี</h3>
    {(Object.keys(limitNames) as UserLimit[]).map((limit) => {
      const usage = account.limits[limit]
      return <div className="entry" key={limit}>
        <div><strong>{limitNames[limit]}</strong><small>{usage ? `ใช้แล้ว ${usage.used} / ${usage.max}` : 'ยังไม่เชื่อม LINE'}</small></div>
        <button type="button" className="secondary" aria-label={`รีเซ็ต ${limitNames[limit]}`} disabled={offline || !usage?.used} onClick={() => open({ type: 'resetLimit', account, limit })}>รีเซ็ต</button>
      </div>
    })}
    <div className="entry"><div><strong>สมัครด้วยอีเมล</strong><small>จำกัดโดย Google · ดูหรือรีเซ็ตจากที่นี่ไม่ได้</small></div></div>
  </section>
}

function Quota({ budgets, open, offline, toggle, toggling, error }: {
  budgets: Snapshot['budgets']; open: OpenOperation; offline: boolean
  toggle: (name: BudgetName, enabled: boolean) => Promise<void>; toggling: BudgetName | null; error: string
}) {
  return <>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="quota">
      {(Object.keys(budgetNames) as BudgetName[]).map((name) => {
        const budget = budgets[name]
        return <section className="surface detail-body" key={name} aria-label={budgetNames[name]}>
          <div className="subhead">
            <h2>{budgetNames[name]}</h2>
            <button type="button" role="switch" className="quota-switch" aria-checked={budget.enabled}
              aria-label={'เปิดหรือปิด ' + budgetNames[name]} aria-describedby={name === 'line' ? 'line-switch-help' : undefined}
              disabled={offline || toggling !== null} onClick={() => void toggle(name, !budget.enabled)}>
              <span className="switch-track" aria-hidden="true" />
              {toggling === name ? 'กำลังบันทึก…' : budget.enabled ? 'เปิด' : 'ปิด'}
            </button>
          </div>
          {name === 'line' && <small id="line-switch-help">ปิดแล้วแอปยังแสดงแจ้งเตือนตามปกติ</small>}
          {budget.daily && <div>
            <small>วันนี้ · {budget.daily.period}</small>
            <p><strong className="quota-count">{budget.daily.count}</strong> / {budget.daily.cap}</p>
          </div>}
          <small>{name === 'line' ? 'เดือนนี้' : 'วันนี้'} · {budget.period}{budget.configured ? '' : ' · ยังไม่มีข้อมูลจากระบบ'}</small>
          <p><strong className="quota-count">{budget.count}</strong> / {budget.cap ?? 'ยังไม่ตั้งเพดาน'}</p>
          {name === 'line' && <small>การส่งครั้งถัดไปจะนับตามยอดจริงของ LINE อีกครั้ง</small>}
          <div className="action-row">
            <button type="button" className="secondary" disabled={offline} onClick={() => open({ type: 'setBudget', name, budget })}>ตั้งเพดาน</button>
            <button type="button" className="danger" disabled={offline || !budget.count} onClick={() => open({ type: 'resetBudget', name, budget })}>{name === 'line' ? 'รีเซ็ตตัวนับรายเดือน' : 'รีเซ็ตตัวนับ'}</button>
          </div>
        </section>
      })}
    </div>
    <p className="muted">โควตาจริงของ Google และ LINE ดูได้ในคอนโซลของผู้ให้บริการเท่านั้น การรีเซ็ตที่นี่ล้างเฉพาะตัวนับของระบบนี้</p>
  </>
}

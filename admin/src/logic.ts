import type { Account, BudgetName, Claim, Device, UserLimit } from './types'

export const staleAfter = 5 * 60_000
export const budgetNames: Record<BudgetName, string> = { ai: 'AI ทั้งระบบ (วันนี้)', line: 'ข้อความ LINE push (เดือนนี้)' }
export const limitNames: Record<UserLimit, string> = { ai: 'คำถาม AI วันนี้', claim: 'ลงทะเบียนเครื่อง (ต่อนาที)', leave: 'ออกจากเครื่อง (ต่อนาที)' }
export const accountPhrase = (account: Account) => account.email || account.uid
export const unlinkPhrase = (device: Device) => device.memberUids.length === 1 ? 'release device' : device.id

export const onlineWindow = 90_000
export const registrationUrl = (code: string) =>
  'https://liff.line.me/2012849012-TL62vtQo/register?code=' + encodeURIComponent(code)

export function status(device: Device, now = Date.now()) {
  if (device.disabled) return 'disabled'
  if (!device.lastSeen) return 'new'
  return now - device.lastSeen <= onlineWindow ? 'online' : 'offline'
}

export const statusLabels = { online: 'ออนไลน์', offline: 'ออฟไลน์', new: 'ยังไม่มีสัญญาณ', disabled: 'ระงับแล้ว' }

export function age(timestamp: number | null, now = Date.now()) {
  if (!timestamp) return '—'
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000))
  if (seconds < 10) return 'เมื่อสักครู่'
  if (seconds < 60) return seconds + ' วินาทีที่แล้ว'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + ' นาทีที่แล้ว'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' ชม. ที่แล้ว'
  return Math.floor(minutes / 1440) + ' วันที่แล้ว'
}

export function date(timestamp: number | null) {
  if (!timestamp) return '—'
  return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)
}

export type Filter = 'all' | 'online' | 'offline' | 'unclaimed'
export function filterDevices(devices: Device[], query: string, filter: Filter, now = Date.now()) {
  const needle = query.trim().toLowerCase()
  return devices.filter((device) => {
    if (!device.id.toLowerCase().includes(needle)) return false
    if (filter === 'unclaimed') return device.memberUids.length === 0
    if (filter === 'offline') return status(device, now) !== 'online'
    return filter === 'all' || status(device, now) === 'online'
  })
}

export function filterAccounts(accounts: Account[], query: string) {
  const needle = query.trim().toLowerCase()
  return accounts.filter(({ uid, name, email, lineId, links }) =>
    [uid, name, email, lineId, ...links.map((link) => link.deviceId)].some((field) => field?.toLowerCase().includes(needle)))
}

function csvField(value: unknown) {
  const text = String(value ?? '')
  const safe = /^[\s]*[=+@\-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function claimStatus(claim: Claim, now = Date.now()) {
  if (claim.used) return 'ใช้แล้ว'
  if (claim.expiresAt && claim.expiresAt <= now) return 'หมดอายุ'
  return 'ยังไม่ใช้'
}

export function claimCsv(claims: Claim[]) {
  const iso = (time: number | null) => time ? new Date(time).toISOString() : ''
  return '\uFEFF' + [
    ['รหัส', 'เครื่อง', 'สถานะ', 'สร้างเมื่อ', 'หมดอายุ', 'หมายเหตุ', 'อ้างอิง'],
    ...claims.map((claim) => [claim.code, claim.deviceId, claimStatus(claim), iso(claim.createdAt), iso(claim.expiresAt), claim.note, claim.claimId]),
  ].map((row) => row.map(csvField).join(',')).join('\r\n')
}

export function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const teamNames = ['Farn', 'Cho', 'Lee', 'Ryu']
export const sessionMs = 12 * 3_600_000
export const lockAfter = 5
export const lockMs = 60_000

export function cleanName(value: string) {
  const name = value.normalize('NFC').replace(/\s+/g, ' ').trim()
  return name && [...name].length <= 40 && !/\p{C}/u.test(name) ? name : null
}

// After a run of failed sign-ins the form waits; returns the ms still to wait, 0 when it may be tried.
export function lockedFor(failures: number[], now: number) {
  const recent = failures.filter((at) => now - at < lockMs)
  return recent.length >= lockAfter ? Math.max(0, recent[recent.length - lockAfter] + lockMs - now) : 0
}

export const auditActions: Record<string, string> = {
  provision: 'ออกเครื่องใหม่', createClaim: 'สร้างรหัสผูกเครื่อง', revokeClaim: 'ยกเลิกรหัส', expireClaim: 'รหัสหมดอายุ',
  cap: 'ตั้งจำนวนผู้ใช้', unlink: 'ปลดบัญชี', unlinkAll: 'ปลดทุกบัญชี', account: 'ระงับ/เปิดใช้บัญชี', deviceAuth: 'ระงับ/เปิดใช้เครื่อง',
  resetUserLimit: 'รีเซ็ตโควตาผู้ใช้', resetBudget: 'รีเซ็ตตัวนับ', setBudget: 'ตั้งเพดาน', toggleBudget: 'เปิด/ปิดการทำงาน',
  deviceReset: 'ออกรหัสผ่านเครื่องใหม่',
}

import type { Account, Claim, Device } from './types'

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
    ['รหัส', 'เครื่อง', 'สถานะ', 'สร้างเมื่อ', 'หมดอายุ', 'หมายเหตุ'],
    ...claims.map((claim) => [claim.code, claim.deviceId, claimStatus(claim), iso(claim.createdAt), iso(claim.expiresAt), claim.note]),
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

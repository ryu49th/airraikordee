export type Device = {
  id: string
  lastSeen: number | null
  protected: boolean
  ownerUid: string | null
  memberUids: string[]
  cap: number
  disabled: boolean
}

export type Link = { deviceId: string; code: string | null; claimedAt: number | null }

export type Account = {
  uid: string
  name: string | null
  email: string | null
  lineId: string | null
  disabled: boolean
  links: Link[]
}

export type Claim = {
  code: string
  deviceId: string
  used: boolean
  note: string | null
  createdAt: number | null
  expiresAt: number | null
}

export type Snapshot = { devices: Device[]; accounts: Account[]; claims: Claim[] }
export type Provisioned = { deviceId: string; code?: string; password?: string }
export type Mutation =
  | { action: 'provision'; requestId: string }
  | { action: 'createClaim'; deviceId: string; note: string; days: number }
  | { action: 'revokeClaim'; deviceId: string; code: string }
  | { action: 'cap'; deviceId: string; cap: number }
  | { action: 'unlink'; deviceId: string; uid: string; confirmation: string; nextUid?: string }
  | { action: 'unlinkAll'; deviceId: string; confirmation: string }
  | { action: 'account'; uid: string; disabled: boolean }
  | { action: 'deviceReset'; deviceId: string; confirmation: string; acknowledged: boolean }
  | { action: 'deviceAuth'; deviceId: string; disabled: boolean; confirmation: string; acknowledged: boolean }

export type MutationResult = { ok: true } | Provisioned | { code: string }

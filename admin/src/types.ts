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
  providers: string[]
  lastSignInAt: number | null
  limits: { ai: Usage | null; claim: Usage; leave: Usage }
  links: Link[]
}

export type Usage = { used: number; max: number }
export type UserLimit = 'ai' | 'claim' | 'leave'
export type BudgetName = 'ai' | 'line'
export type Budget = { period: string; count: number; enabled: boolean; cap: number | null; configured: boolean; daily?: { period: string; count: number; cap: number } }

export type Claim = {
  code: string
  claimId: string | null
  deviceId: string
  used: boolean
  note: string | null
  createdAt: number | null
  expiresAt: number | null
}

export type AuditEntry = { id: string; ts: number | null; uid: string; who: string | null; by: string | null; action: string; target: string; status: 'done' | 'failed'; shared: boolean }
export type Me = { shared: boolean; expiresAt: number | null }
export type Snapshot = { at: number; devices: Device[]; accounts: Account[]; claims: Claim[]; budgets: Record<BudgetName, Budget>; audit: AuditEntry[]; me: Me }
export type Provisioned = { deviceId: string; code?: string; password?: string }
type Action =
  | { action: 'provision'; requestId: string }
  | { action: 'createClaim'; deviceId: string; note: string; days: number | null }
  | { action: 'revokeClaim'; deviceId: string; code: string }
  | { action: 'cap'; deviceId: string; cap: number }
  | { action: 'unlink'; deviceId: string; uid: string; confirmation: string; acknowledged: boolean; nextUid?: string }
  | { action: 'unlinkAll'; deviceId: string; confirmation: string; acknowledged: boolean }
  | { action: 'account'; uid: string; disabled: boolean; confirmation: string }
  | { action: 'resetUserLimit'; uid: string; limit: UserLimit }
  | { action: 'resetBudget'; budget: BudgetName; confirmation: string }
  | { action: 'setBudget'; budget: BudgetName; cap: number; dailyCap?: number }
  | { action: 'toggleBudget'; budget: BudgetName; enabled: boolean }
  | { action: 'deviceReset'; deviceId: string; confirmation: string; acknowledged: boolean }
  | { action: 'deviceAuth'; deviceId: string; disabled: boolean; confirmation: string; acknowledged: boolean }

export type Mutation = Action & { by?: string }
export type MutationResult = { ok: true } | Provisioned | { code: string }

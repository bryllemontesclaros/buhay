import { validateBackupRow, validateBackupProfileValue } from './backupValidation.js'
import { sanitizeReceiptReferences } from './receiptPaths.js'

/** Backup format and restore planning. No Firebase calls or account-specific state. */
export const BACKUP_VERSION = 4
export const BACKUP_COLLECTION_KEYS = Object.freeze([
  'income', 'expenses', 'bills', 'goals', 'debts', 'accounts',
  'budgets', 'receipts', 'transfers', 'calendarEvents',
  'balanceOverrideLog', 'portfolioHoldings',
])

// Restore only portable settings. Identity, onboarding state, billing, usage
// limits and privacy/security controls belong to the receiving account.
export const BACKUP_PROFILE_KEYS = Object.freeze([
  'currency', 'dailyBalanceOverrides', 'monthStartBalances',
  'cryptoPrices', 'cryptoForexRate', 'notificationPrefs', 'preferredSpace',
])

const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key)
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isPlainRecord = value => isRecord(value) && (
  Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null
)

function assertJsonValue(value, label) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value)) return
  if (Array.isArray(value)) {
    value.forEach(item => assertJsonValue(item, label))
    return
  }
  if (!isPlainRecord(value)) throw new Error(`Invalid value in ${label}.`)
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key) || /^__.*__$/.test(key)) {
      throw new Error(`Invalid field in ${label}.`)
    }
    assertJsonValue(item, label)
  }
}

function isDocumentId(value) {
  return typeof value === 'string' && value.trim() === value && value.length > 0
    && value !== '.' && value !== '..' && !/[\/\\\u0000-\u001f\u007f]/.test(value)
    && !/^__.*__$/.test(value) && new TextEncoder().encode(value).length <= 1500
}

export function portableBackupProfile(profile, { legacy = false } = {}) {
  if (!isPlainRecord(profile)) throw new Error('Invalid profile data in backup.')
  const result = {}
  for (const key of BACKUP_PROFILE_KEYS) {
    if (!owns(profile, key)) continue
    let value = profile[key]
    if (legacy && key === 'cryptoForexRate' && typeof value === 'string'
      && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) value = Number(value)
    if (!validateBackupProfileValue(key, value)) throw new Error(`Invalid ${key} in backup profile.`)
    assertJsonValue(value, 'backup profile')
    result[key] = value
  }
  return result
}

/** Only explicitly included collections can participate in replacement. */
export function normalizeBackupData(raw, { requireIds = false, legacy = false, uid } = {}) {
  if (!isPlainRecord(raw)) throw new Error('Unrecognized backup structure.')
  const normalized = {}
  for (const col of BACKUP_COLLECTION_KEYS) {
    if (!owns(raw, col)) continue
    const rows = raw[col]
    if (!Array.isArray(rows)) throw new Error(`Invalid ${col} collection in backup.`)
    const ids = new Set()
    normalized[col] = rows.map((row, index) => {
      if (!isPlainRecord(row)) throw new Error(`Invalid record in ${col}.`)
      assertJsonValue(row, col)
      const id = owns(row, '_id') ? row._id : row.id
      if (owns(row, 'id') && row.id !== undefined && !isDocumentId(row.id)) throw new Error(`Invalid document id in ${col}.`)
      if (id !== undefined && !isDocumentId(id)) throw new Error(`Invalid document id in ${col}.`)
      if (id === undefined && requireIds) throw new Error(`Missing document id in ${col}.`)
      if (id !== undefined && ids.has(id)) throw new Error(`Duplicate document id in ${col}.`)
      if (id !== undefined) ids.add(id)
      let validated
      try {
        validated = validateBackupRow(col, row, { legacy })
      } catch (error) {
        // Report the collection and position without showing sensitive record
        // content or letting malformed data silently turn into an empty row.
        throw new Error(`${error.message} Review ${col} record #${index + 1}${id ? ` (ID ${id})` : ''}.`)
      }
      return col === 'receipts' ? sanitizeReceiptReferences(validated, uid) : validated
    })
  }
  if (owns(raw, 'profile')) {
    const profile = portableBackupProfile(raw.profile, { legacy })
    // A legacy payload that contains only account metadata is not an empty
    // portable profile. An explicitly empty profile, however, is meaningful.
    if (Object.keys(raw.profile).length === 0 || Object.keys(profile).length > 0) normalized.profile = profile
  }
  if (Object.keys(normalized).length === 0) throw new Error('The backup contains no supported data.')
  return normalized
}

// Buhay writes createdAt/updatedAt as epoch milliseconds and date keys as
// strings. Normalize older Firestore Timestamp or Date values to the same
// numeric time representation rather than serializing them as opaque maps.
// Undefined object properties are omitted; unsupported values fail loudly.
export function serializeBackupSnapshot(value) {
  if (value instanceof Date) {
    const time = value.getTime()
    if (!Number.isFinite(time)) throw new Error('Invalid date in backup source.')
    return time
  }
  if (isRecord(value) && !isPlainRecord(value) && typeof value.toMillis === 'function') {
    const time = value.toMillis()
    if (!Number.isFinite(time)) throw new Error('Invalid timestamp in backup source.')
    return time
  }
  if (Array.isArray(value)) return value.map(serializeBackupSnapshot)
  if (isPlainRecord(value)) {
    return Object.fromEntries(Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, serializeBackupSnapshot(item)]))
  }
  assertJsonValue(value, 'backup source')
  return value
}

export function buildBackupPayload(data = {}, profile) {
  const input = Object.fromEntries(BACKUP_COLLECTION_KEYS
    .filter(col => owns(data, col))
    .map(col => [col, serializeBackupSnapshot(data[col])]))
  const sourceProfile = profile !== undefined ? profile : data.profile
  if (sourceProfile !== undefined) {
    if (!isPlainRecord(sourceProfile)) throw new Error('Invalid profile data in backup source.')
    // Do not serialize protected fields from the account profile.
    const candidate = Object.fromEntries(BACKUP_PROFILE_KEYS
      .filter(key => owns(sourceProfile, key) && sourceProfile[key] !== undefined)
      .map(key => [key, serializeBackupSnapshot(sourceProfile[key])]))
    input.profile = portableBackupProfile(candidate, { legacy: true })
  }
  const normalized = normalizeBackupData(input, { requireIds: true, legacy: true })
  const counts = Object.fromEntries(BACKUP_COLLECTION_KEYS
    .filter(col => owns(normalized, col))
    .map(col => [col, normalized[col].length]))
  return {
    $schema: 'https://buhay.app/schemas/backup-v4.json',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    app: 'Buhay',
    user: {
      displayName: sourceProfile?.name || sourceProfile?.displayName || '',
      currency: sourceProfile?.currency || 'PHP',
    },
    counts,
    data: normalized,
  }
}

function normalizeLegacyTimestamps(value) {
  if (Array.isArray(value)) return value.map(normalizeLegacyTimestamps)
  if (!isPlainRecord(value)) return value
  const keys = Object.keys(value)
  if (keys.length >= 2 && keys.every(key => ['seconds', 'nanoseconds', 'type'].includes(key))
    && Number.isSafeInteger(value.seconds) && Number.isInteger(value.nanoseconds)
    && value.nanoseconds >= 0 && value.nanoseconds < 1_000_000_000
    && (!owns(value, 'type') || value.type === 'firestore/timestamp/1.0')) {
    return value.seconds * 1000 + value.nanoseconds / 1_000_000
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeLegacyTimestamps(item)]))
}

export function parseBackupPayload(jsonText) {
  let parsed
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error('Invalid JSON format. Please upload a valid Buhay backup file.')
  }
  if (!isPlainRecord(parsed)) throw new Error('Unrecognized backup structure.')
  const version = Number(parsed.version ?? (parsed.$schema ? 3 : owns(parsed, 'data') ? 2 : 1))
  if (!Number.isInteger(version) || version < 1 || version > BACKUP_VERSION) {
    throw new Error('Unsupported Buhay backup version.')
  }
  let raw = parsed
  if (owns(parsed, 'data')) {
    if (!isPlainRecord(parsed.data)) throw new Error('Unrecognized backup structure.')
    raw = { ...parsed.data }
    // Older envelopes may store the actual profile beside data. The v3
    // user summary was not a profile snapshot and must not replace one.
    if (!owns(raw, 'profile') && owns(parsed, 'profile')) raw.profile = parsed.profile
  }
  if (version < BACKUP_VERSION) {
    // Some older envelopes used null for data that was never included.
    // Only an explicit array can authorize clearing a collection.
    raw = { ...raw }
    for (const key of [...BACKUP_COLLECTION_KEYS, 'profile']) {
      if (raw[key] === null) delete raw[key]
    }
  }
  // Canonicalize recognized legacy timestamps before semantic validation.
  const portable = normalizeBackupData(version < BACKUP_VERSION ? normalizeLegacyTimestamps(raw) : raw,
    { requireIds: version >= BACKUP_VERSION, legacy: version < BACKUP_VERSION })
  const totalRecords = BACKUP_COLLECTION_KEYS.reduce((sum, col) => sum + (portable[col]?.length || 0), 0)
  return {
    version,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
    totalRecords,
    normalized: portable,
  }
}

function sanitizeRestoreDoc(row) {
  const payload = { ...row }
  delete payload._id
  delete payload.id
  return payload
}

/** Resolve all IDs before writes; preserve IDs and legacy account references. */
export function prepareBackupRestore(backup, createId, { uid } = {}) {
  const normalized = normalizeBackupData(backup, { uid })
  const prepared = {}
  for (const col of BACKUP_COLLECTION_KEYS) {
    if (!owns(normalized, col)) continue
    const used = new Set(normalized[col].map(row => row._id ?? row.id).filter(id => id !== undefined))
    prepared[col] = normalized[col].map(row => {
      let id = row._id ?? row.id
      if (id === undefined) {
        id = createId(col)
        if (!isDocumentId(id) || used.has(id)) throw new Error(`Could not create a unique id in ${col}.`)
        used.add(id)
      }
      return { id, data: sanitizeRestoreDoc(row) }
    })
  }
  if (owns(normalized, 'profile')) prepared.profile = normalized.profile
  return prepared
}

function mergeSettings(previous, incoming) {
  const result = { ...previous }
  for (const [key, value] of Object.entries(incoming)) {
    result[key] = isPlainRecord(value) && Object.keys(value).length > 0 && isPlainRecord(previous[key])
      ? mergeSettings(previous[key], value)
      : value
  }
  return result
}

/** Operations hold inverse values, allowing targeted best-effort rollback. */
export function planBackupRestore(prepared, original, mode = 'merge') {
  if (mode !== 'merge' && mode !== 'replace') throw new Error('Invalid backup restore mode.')
  const writes = []
  const deletes = []
  for (const col of BACKUP_COLLECTION_KEYS) {
    if (!owns(prepared, col)) continue
    const previous = new Map(original[col].map(row => [row.id, row.data]))
    const retained = new Set()
    for (const row of prepared[col]) {
      retained.add(row.id)
      writes.push({ col, id: row.id, before: previous.get(row.id) ?? null, after: row.data })
    }
    if (mode === 'replace') {
      for (const [id, data] of previous) {
        if (!retained.has(id)) deletes.push({ col, id, before: data, after: null })
      }
    }
  }
  if (owns(prepared, 'profile') && Object.keys(prepared.profile).length > 0) {
    const before = original.profile ?? null
    const base = { ...(before || {}) }
    // A partial or legacy profile may not have captured every setting. Replace
    // included fields (including explicit empty maps) rather than erasing any
    // omitted setting. Protected account fields are likewise untouched.
    const after = mode === 'replace'
      ? { ...base, ...prepared.profile }
      : mergeSettings(base, prepared.profile)
    const profileKeys = Object.keys(prepared.profile)
    writes.push({ col: 'profile', id: 'main', before, after, profileKeys })
  }
  // Complete writes before removing stale records. A small restore fits into
  // one atomic batch; larger restores can roll back the batches that committed.
  return [...writes, ...deletes]
}

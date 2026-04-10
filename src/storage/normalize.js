/**
 * Defensive Normalisierung für Daten aus localStorage / Import / alter Struktur.
 * @import './types.js'
 */
import {
  MAX_AUDIT_ENTRIES_PER_PATIENT,
  sanitizeAuditAction,
} from '../domain/auditLog.js'
import { getDefaultNoteType, sanitizeNoteType } from '../domain/noteTypes.js'
import { sanitizeNoteStatus } from '../domain/noteStatus.js'
import { createId } from './id.js'

/**
 * @param {unknown} value
 * @returns {string}
 */
const asNonEmptyString = (value) => {
  if (value == null) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

/**
 * @param {unknown} value
 * @param {string} fallbackIso
 * @returns {string}
 */
export const sanitizeIsoDate = (value, fallbackIso) => {
  try {
    if (value == null) return fallbackIso
    if (typeof value === 'number' && Number.isFinite(value)) {
      const d = new Date(value)
      if (Number.isNaN(d.getTime())) return fallbackIso
      return d.toISOString()
    }
    const s = typeof value === 'string' ? value.trim() : ''
    if (!s) return fallbackIso
    const t = Date.parse(s)
    if (Number.isNaN(t)) return fallbackIso
    return new Date(t).toISOString()
  } catch {
    return fallbackIso
  }
}

/**
 * @param {unknown} raw
 * @returns {import('./types.js').PatientAuditEntry | null}
 */
const normalizeAuditEntry = (raw) => {
  if (!raw || typeof raw !== 'object') return null
  const e = /** @type {Record<string, unknown>} */ (raw)
  const now = new Date().toISOString()
  const action = sanitizeAuditAction(e.action)
  const meta = e.meta && typeof e.meta === 'object' && !Array.isArray(e.meta) ? { ...e.meta } : undefined
  return {
    id: asNonEmptyString(e.id) || createId(),
    at: sanitizeIsoDate(e.at, now),
    userId: asNonEmptyString(e.userId),
    username: asNonEmptyString(e.username) || 'Unbekannt',
    action,
    noteId: asNonEmptyString(e.noteId),
    noteTitle: asNonEmptyString(e.noteTitle),
    meta,
  }
}

/**
 * @param {unknown} raw
 * @returns {import('./types.js').PatientAuditEntry[]}
 */
const normalizeAuditLog = (raw) => {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const n = normalizeAuditEntry(item)
    if (n) out.push(n)
  }
  if (out.length <= MAX_AUDIT_ENTRIES_PER_PATIENT) return out
  return out.slice(-MAX_AUDIT_ENTRIES_PER_PATIENT)
}

/**
 * @param {unknown} patient
 * @returns {import('./types.js').Patient | null}
 */
const normalizePatientCore = (patient) => {
  if (!patient || typeof patient !== 'object') return null
  const p = /** @type {Record<string, unknown>} */ (patient)
  const displayName =
    asNonEmptyString(p.displayName || p.shortCode) || 'Ohne Anzeigenamen'
  let tasks = []
  if (Array.isArray(p.tasks)) {
    tasks = p.tasks.map((t) => asNonEmptyString(t)).filter(Boolean)
  } else if (Array.isArray(p.tags)) {
    tasks = p.tags.map((t) => asNonEmptyString(t)).filter(Boolean)
  }
  const id = asNonEmptyString(p.id) || createId()
  const now = new Date().toISOString()
  const createdAt = sanitizeIsoDate(p.createdAt, now)
  const auditLog = normalizeAuditLog(p.auditLog)
  const deletedAtRaw = asNonEmptyString(p.deletedAt)
  const deletedAt = deletedAtRaw ? sanitizeIsoDate(deletedAtRaw, '') : ''
  return { id, displayName, tasks, createdAt, auditLog, deletedAt }
}

/**
 * @param {unknown} patient
 * @returns {import('./types.js').Patient | null}
 */
export const normalizePatient = (patient) => {
  try {
    return normalizePatientCore(patient)
  } catch {
    return null
  }
}

/**
 * @param {unknown} note
 * @returns {import('./types.js').Note | null}
 */
const normalizeNoteCore = (note) => {
  if (!note || typeof note !== 'object') return null
  const n = /** @type {Record<string, unknown>} */ (note)
  const rawType = asNonEmptyString(n.type ?? n.category)
  const type = rawType ? sanitizeNoteType(rawType) : getDefaultNoteType()
  const title = asNonEmptyString(n.title) || 'Ohne Titel'
  let bullets = []
  if (Array.isArray(n.bullets)) {
    bullets = n.bullets.map((b) => asNonEmptyString(b)).filter(Boolean)
  }
  const patientId = asNonEmptyString(n.patientId)
  const id = asNonEmptyString(n.id) || createId()
  const status = sanitizeNoteStatus(n.status)
  const now = new Date().toISOString()
  const createdAt = sanitizeIsoDate(n.createdAt, now)
  const updatedAt = sanitizeIsoDate(n.updatedAt ?? n.createdAt, createdAt)
  const createdByUserId = asNonEmptyString(n.createdByUserId)
  const createdByUsername = asNonEmptyString(n.createdByUsername)
  const updatedByUserId = asNonEmptyString(n.updatedByUserId)
  const updatedByUsername = asNonEmptyString(n.updatedByUsername)
  const dueRaw = asNonEmptyString(n.dueDate)
  const dueDate = dueRaw ? sanitizeIsoDate(dueRaw, '') : ''
  const deletedAtRaw = asNonEmptyString(n.deletedAt)
  const deletedAt = deletedAtRaw ? sanitizeIsoDate(deletedAtRaw, '') : ''
  return {
    id,
    patientId,
    type,
    title,
    bullets,
    status,
    createdAt,
    updatedAt,
    createdByUserId,
    createdByUsername,
    updatedByUserId,
    updatedByUsername,
    dueDate,
    deletedAt,
  }
}

/**
 * @param {unknown} note
 * @returns {import('./types.js').Note | null}
 */
export const normalizeNote = (note) => {
  try {
    return normalizeNoteCore(note)
  } catch {
    return null
  }
}

/**
 * @param {unknown} u
 * @returns {import('./types.js').AppUser | null}
 */
const normalizeUserCore = (u) => {
  if (!u || typeof u !== 'object') return null
  const o = /** @type {Record<string, unknown>} */ (u)
  const id = asNonEmptyString(o.id)
  const username = asNonEmptyString(o.username)
  if (!id || !username) return null
  const role = o.role === 'admin' ? 'admin' : 'user'
  const isActive = o.isActive !== false && o.status !== 'deactivated'
  const passwordHashRaw = o.passwordHash != null ? String(o.passwordHash) : ''
  const passwordHash = passwordHashRaw ? passwordHashRaw.toLowerCase() : ''
  const legacyPassword = o.password != null ? String(o.password) : ''
  if (!passwordHash && !legacyPassword) return null
  return { id, username, role, isActive, passwordHash, legacyPassword }
}

/**
 * @param {unknown} u
 * @returns {import('./types.js').AppUser | null}
 */
export const normalizeUser = (u) => {
  try {
    return normalizeUserCore(u)
  } catch {
    return null
  }
}

/**
 * @param {unknown} list
 * @returns {import('./types.js').AppUser[]}
 */
export const normalizeUsersArray = (list) => {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    const u = normalizeUser(item)
    if (u) out.push(u)
  }
  return out
}

/**
 * @param {unknown} value
 * @param {(item: unknown) => unknown} normalizeItem
 * @returns {unknown[]}
 */
const normalizeEntityArray = (value, normalizeItem) => {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    try {
      const n = normalizeItem(item)
      if (n != null) out.push(n)
    } catch {
      /* Eintrag überspringen */
    }
  }
  return out
}

/**
 * @param {unknown} raw
 * @returns {Record<string, import('./types.js').Patient[]>}
 */
export const normalizePatientsByUserMap = (raw) => {
  if (!raw || typeof raw !== 'object') return {}
  const o = /** @type {Record<string, unknown>} */ (raw)
  /** @type {Record<string, import('./types.js').Patient[]>} */
  const out = {}
  for (const [userId, arr] of Object.entries(o)) {
    if (typeof userId !== 'string' || !userId) continue
    try {
      const patients = normalizeEntityArray(arr, normalizePatient)
      out[userId] = /** @type {import('./types.js').Patient[]} */ (patients)
    } catch {
      out[userId] = []
    }
  }
  return out
}

/**
 * @param {unknown} raw
 * @returns {Record<string, import('./types.js').Note[]>}
 */
export const normalizeNotesByUserMap = (raw) => {
  if (!raw || typeof raw !== 'object') return {}
  const o = /** @type {Record<string, unknown>} */ (raw)
  /** @type {Record<string, import('./types.js').Note[]>} */
  const out = {}
  for (const [userId, arr] of Object.entries(o)) {
    if (typeof userId !== 'string' || !userId) continue
    try {
      const notes = normalizeEntityArray(arr, normalizeNote)
      out[userId] = /** @type {import('./types.js').Note[]} */ (notes)
    } catch {
      out[userId] = []
    }
  }
  return out
}

/**
 * Stellt Buckets bereit und entfernt Einträge ohne zugehörigen Benutzer.
 * @param {import('./types.js').AppUser[]} users
 * @param {Record<string, import('./types.js').Patient[]>} patientsByUser
 * @param {Record<string, import('./types.js').Note[]>} notesByUser
 */
export const alignBucketsToUsers = (users, patientsByUser, notesByUser) => {
  const ids = new Set(users.map((u) => u.id))
  /** @type {Record<string, import('./types.js').Patient[]>} */
  const p = {}
  /** @type {Record<string, import('./types.js').Note[]>} */
  const n = {}
  for (const id of ids) {
    p[id] = Array.isArray(patientsByUser[id]) ? patientsByUser[id] : []
    n[id] = Array.isArray(notesByUser[id]) ? notesByUser[id] : []
  }
  return { patientsByUser: p, notesByUser: n }
}

/**
 * @param {unknown} parsed — altes kombiniertes Root-Objekt
 * @returns {{ users: import('./types.js').AppUser[], patientsByUser: Record<string, import('./types.js').Patient[]>, notesByUser: Record<string, import('./types.js').Note[]> }}
 */
export const splitLegacyCombinedStore = (parsed) => {
  const users = normalizeUsersArray(parsed?.users)
  /** @type {Record<string, import('./types.js').Patient[]>} */
  let patientsByUser = {}
  /** @type {Record<string, import('./types.js').Note[]>} */
  let notesByUser = {}
  const rawData = parsed?.userData && typeof parsed.userData === 'object' ? parsed.userData : {}
  for (const user of users) {
    try {
      const bucket = /** @type {Record<string, unknown>} */ (rawData[user.id])
      if (bucket && typeof bucket === 'object') {
        patientsByUser[user.id] = /** @type {import('./types.js').Patient[]} */ (
          normalizeEntityArray(bucket.patients, normalizePatient)
        )
        notesByUser[user.id] = /** @type {import('./types.js').Note[]} */ (
          normalizeEntityArray(bucket.notes, normalizeNote)
        )
      } else {
        patientsByUser[user.id] = []
        notesByUser[user.id] = []
      }
    } catch {
      patientsByUser[user.id] = []
      notesByUser[user.id] = []
    }
  }
  const aligned = alignBucketsToUsers(users, patientsByUser, notesByUser)
  patientsByUser = aligned.patientsByUser
  notesByUser = aligned.notesByUser
  return { users, patientsByUser, notesByUser }
}

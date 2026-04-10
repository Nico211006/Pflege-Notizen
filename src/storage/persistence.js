/**
 * Getrennte localStorage-Dateien + Migration vom kombinierten v1-Format.
 * @import './types.js'
 */
import { ensureDefaultAdminAccount } from './admin.js'
import {
  LEGACY_SINGLE_USER_KEY,
  STORAGE_ENVELOPE_VERSION,
  STORAGE_LEGACY_COMBINED_V1,
  STORAGE_NOTES,
  STORAGE_PATIENTS,
  STORAGE_USERS,
} from './keys.js'
import { createId } from './id.js'
import {
  alignBucketsToUsers,
  normalizeNotesByUserMap,
  normalizePatientsByUserMap,
  normalizeUser,
  normalizeUsersArray,
  normalizeNote,
  normalizePatient,
  splitLegacyCombinedStore,
} from './normalize.js'
import { repairLoadedAppData } from './repair.js'

/**
 * @param {string | null} raw
 * @returns {unknown}
 */
export const safeParseJson = (raw) => {
  if (raw == null || typeof raw !== 'string' || raw === '') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * @param {string | null} raw
 * @returns {import('./types.js').AppUser[]}
 */
const parseUsersFile = (raw) => {
  const parsed = safeParseJson(raw)
  if (!parsed || typeof parsed !== 'object') return []
  const o = /** @type {Record<string, unknown>} */ (parsed)
  if (Array.isArray(o.users)) {
    return normalizeUsersArray(o.users)
  }
  if (Array.isArray(parsed)) return normalizeUsersArray(parsed)
  return []
}

/**
 * @param {string | null} raw
 * @param {'patients' | 'notes'} kind
 * @returns {Record<string, unknown[]>}
 */
const parseByUserFile = (raw, kind) => {
  const parsed = safeParseJson(raw)
  if (!parsed || typeof parsed !== 'object') return {}
  const o = /** @type {Record<string, unknown>} */ (parsed)
  if (o.byUserId && typeof o.byUserId === 'object') {
    return kind === 'patients'
      ? normalizePatientsByUserMap(o.byUserId)
      : normalizeNotesByUserMap(o.byUserId)
  }
  const vals = Object.values(o)
  const looksLikeMap = vals.length > 0 && vals.every((v) => Array.isArray(v))
  if (looksLikeMap && !('users' in o)) {
    return kind === 'patients' ? normalizePatientsByUserMap(parsed) : normalizeNotesByUserMap(parsed)
  }
  return {}
}

/**
 * @returns {{ users: import('./types.js').AppUser[], patientsByUser: Record<string, import('./types.js').Patient[]>, notesByUser: Record<string, import('./types.js').Note[]> }}
 */
const buildLegacySingleUserStore = () => {
  try {
    const raw = localStorage.getItem(LEGACY_SINGLE_USER_KEY)
    if (!raw) return { users: [], patientsByUser: {}, notesByUser: {} }
    const parsed = safeParseJson(raw)
    const patientsRaw = Array.isArray(parsed?.patients) ? parsed.patients : []
    const notesRaw = Array.isArray(parsed?.notes) ? parsed.notes : []
    /** @type {import('./types.js').Patient[]} */
    const patients = []
    /** @type {import('./types.js').Note[]} */
    const notes = []
    for (const x of patientsRaw) {
      const p = normalizePatient(x)
      if (p) patients.push(p)
    }
    for (const x of notesRaw) {
      const n = normalizeNote(x)
      if (n) notes.push(n)
    }
    if (patients.length === 0 && notes.length === 0) return { users: [], patientsByUser: {}, notesByUser: {} }
    const userId = createId()
    const u = normalizeUser({ id: userId, username: 'lokal', password: 'lokal123' })
    if (!u) return { users: [], patientsByUser: {}, notesByUser: {} }
    return {
      users: [u],
      patientsByUser: { [userId]: patients },
      notesByUser: { [userId]: notes },
    }
  } catch {
    return { users: [], patientsByUser: {}, notesByUser: {} }
  }
}

/**
 * @param {import('./types.js').AppUser[]} users
 * @param {Record<string, import('./types.js').Patient[]>} patientsByUser
 * @param {Record<string, import('./types.js').Note[]>} notesByUser
 */
export const saveAppData = (users, patientsByUser, notesByUser) => {
  try {
    const usersPayload = JSON.stringify({ v: STORAGE_ENVELOPE_VERSION, users })
    const patientsPayload = JSON.stringify({ v: STORAGE_ENVELOPE_VERSION, byUserId: patientsByUser })
    const notesPayload = JSON.stringify({ v: STORAGE_ENVELOPE_VERSION, byUserId: notesByUser })
    localStorage.setItem(STORAGE_USERS, usersPayload)
    localStorage.setItem(STORAGE_PATIENTS, patientsPayload)
    localStorage.setItem(STORAGE_NOTES, notesPayload)
  } catch (e) {
    if (import.meta.env.DEV) console.error('[Pflege-Notizen] Speichern fehlgeschlagen', e)
  }
}

/**
 * @returns {import('./types.js').AppData}
 */
export const loadAppData = () => {
  let users = []
  /** @type {Record<string, import('./types.js').Patient[]>} */
  let patientsByUser = {}
  /** @type {Record<string, import('./types.js').Note[]>} */
  let notesByUser = {}
  let didMigrate = false

  const rawUsers = localStorage.getItem(STORAGE_USERS)
  if (rawUsers !== null) {
    users = parseUsersFile(rawUsers)
    patientsByUser = /** @type {Record<string, import('./types.js').Patient[]>} */ (
      parseByUserFile(localStorage.getItem(STORAGE_PATIENTS), 'patients')
    )
    notesByUser = /** @type {Record<string, import('./types.js').Note[]>} */ (
      parseByUserFile(localStorage.getItem(STORAGE_NOTES), 'notes')
    )
  }

  if (users.length === 0) {
    const combinedRaw = localStorage.getItem(STORAGE_LEGACY_COMBINED_V1)
    if (combinedRaw) {
      const split = splitLegacyCombinedStore(safeParseJson(combinedRaw) ?? {})
      if (split.users.length > 0) {
        users = split.users
        patientsByUser = split.patientsByUser
        notesByUser = split.notesByUser
        didMigrate = true
      }
    }
  }

  if (users.length === 0) {
    const leg = buildLegacySingleUserStore()
    if (leg.users.length > 0) {
      users = leg.users
      patientsByUser = leg.patientsByUser
      notesByUser = leg.notesByUser
      didMigrate = true
    }
  }

  const repairedLoad = repairLoadedAppData(users, patientsByUser, notesByUser)
  users = repairedLoad.users
  patientsByUser = repairedLoad.patientsByUser
  notesByUser = repairedLoad.notesByUser
  if (repairedLoad.dirty) {
    didMigrate = true
    if (import.meta.env.DEV) {
      console.info('[Pflege-Notizen] Datenstruktur repariert (ungültige Einträge bereinigt oder angepasst).')
    }
  }

  /** Wenn false, legt ensureDefaultAdmin ggf. den ersten Account an — dann muss gespeichert werden. */
  const hadUsersBeforeAdmin = users.length > 0

  let aligned = alignBucketsToUsers(users, patientsByUser, notesByUser)
  patientsByUser = aligned.patientsByUser
  notesByUser = aligned.notesByUser

  let repaired = ensureDefaultAdminAccount(users, patientsByUser, notesByUser)
  users = repaired.users
  patientsByUser = repaired.patientsByUser
  notesByUser = repaired.notesByUser

  aligned = alignBucketsToUsers(users, patientsByUser, notesByUser)
  patientsByUser = aligned.patientsByUser
  notesByUser = aligned.notesByUser

  const shouldPersist = didMigrate || !hadUsersBeforeAdmin
  if (shouldPersist) {
    saveAppData(users, patientsByUser, notesByUser)
  }

  if (users.length > 0 && localStorage.getItem(STORAGE_LEGACY_COMBINED_V1) !== null) {
    if (didMigrate || rawUsers !== null) {
      localStorage.removeItem(STORAGE_LEGACY_COMBINED_V1)
    }
  }

  if (import.meta.env.DEV) {
    console.info('[Pflege-Notizen] Daten geladen:', users.length, 'Benutzer (Speicher: users / patients / notes getrennt)')
  }

  return { users, patientsByUser, notesByUser }
}

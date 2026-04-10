/**
 * Strukturreparatur nach dem Laden (kaputte IDs, fehlende Arrays, verwaiste Referenzen).
 * @import './types.js'
 */
import { sanitizeNoteType } from '../domain/noteTypes.js'
import { sanitizeNoteStatus } from '../domain/noteStatus.js'
import { createId } from './id.js'
import { normalizeNote, normalizePatient } from './normalize.js'

/**
 * @template T
 * @param {() => T} fn
 * @param {T} fallback
 * @returns {T}
 */
export const safeCall = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

/**
 * @param {unknown} m
 * @returns {Record<string, unknown[]>}
 */
const coerceToByUserArrays = (m) => {
  if (!m || typeof m !== 'object') return {}
  /** @type {Record<string, unknown[]>} */
  const out = {}
  for (const [k, v] of Object.entries(m)) {
    if (typeof k !== 'string' || !k) continue
    out[k] = Array.isArray(v) ? v : []
  }
  return out
}

/**
 * @param {unknown} list
 * @returns {{ users: import('./types.js').AppUser[], dirty: boolean }}
 */
const filterCoherentUsers = (list) => {
  let dirty = false
  if (!Array.isArray(list)) return { users: [], dirty: true }
  /** @type {import('./types.js').AppUser[]} */
  const out = []
  for (const u of list) {
    if (!u || typeof u !== 'object') {
      dirty = true
      continue
    }
    const o = /** @type {import('./types.js').AppUser} */ (u)
    if (typeof o.id !== 'string' || !o.id) {
      dirty = true
      continue
    }
    if (typeof o.username !== 'string' || !o.username.trim()) {
      dirty = true
      continue
    }
    if (!o.passwordHash && !o.legacyPassword) {
      dirty = true
      continue
    }
    if (o.role !== 'admin' && o.role !== 'user') {
      dirty = true
      out.push({ ...o, role: 'user', isActive: o.isActive !== false })
      continue
    }
    out.push({ ...o, isActive: o.isActive !== false })
  }
  if (out.length !== list.length) dirty = true
  return { users: out, dirty }
}

/**
 * Zweiter Account mit gleicher ID → neue ID, leere Buckets (Daten bleiben beim ersten Konto).
 * @param {import('./types.js').AppUser[]} users
 * @param {Record<string, import('./types.js').Patient[]>} patientsByUser
 * @param {Record<string, import('./types.js').Note[]>} notesByUser
 */
const repairDuplicateUserIds = (users, patientsByUser, notesByUser) => {
  let dirty = false
  const seen = new Set()
  /** @type {import('./types.js').AppUser[]} */
  const nextUsers = []
  const p = { ...patientsByUser }
  const n = { ...notesByUser }
  for (const u of users) {
    if (seen.has(u.id)) {
      dirty = true
      const newId = createId()
      nextUsers.push({ ...u, id: newId })
      p[newId] = []
      n[newId] = []
      seen.add(newId)
      continue
    }
    seen.add(u.id)
    nextUsers.push(u)
  }
  return { users: nextUsers, patientsByUser: p, notesByUser: n, dirty }
}

/**
 * Pro Benutzer: Einträge normalisieren, doppelte Patient-/Notiz-IDs neu vergeben,
 * Notizen ohne gültigen Patienten auf patientId '' setzen, Typen und Daten absichern.
 * @param {import('./types.js').AppUser[]} users
 * @param {Record<string, import('./types.js').Patient[]>} patientsByUser
 * @param {Record<string, import('./types.js').Note[]>} notesByUser
 */
const repairPerUserBuckets = (users, patientsByUser, notesByUser) => {
  let dirty = false
  const p = { ...patientsByUser }
  const n = { ...notesByUser }
  for (const u of users) {
    const uid = u.id
    const rawPat = Array.isArray(p[uid]) ? p[uid] : []
    const rawNotes = Array.isArray(n[uid]) ? n[uid] : []
    if (!Array.isArray(p[uid]) || !Array.isArray(n[uid])) dirty = true

    /** @type {import('./types.js').Patient[]} */
    const patients = []
    const seenPid = new Set()
    for (const item of rawPat) {
      const pat = safeCall(() => normalizePatient(item), null)
      if (!pat) {
        dirty = true
        continue
      }
      let pid = pat.id
      if (seenPid.has(pid)) {
        dirty = true
        pid = createId()
      }
      seenPid.add(pid)
      if (pid !== pat.id) patients.push({ ...pat, id: pid })
      else patients.push(pat)
    }

    const patientIds = new Set(patients.map((x) => x.id))

    /** @type {import('./types.js').Note[]} */
    const notes = []
    const seenNid = new Set()
    for (const item of rawNotes) {
      const note = safeCall(() => normalizeNote(item), null)
      if (!note) {
        dirty = true
        continue
      }
      let nid = note.id
      if (seenNid.has(nid)) {
        dirty = true
        nid = createId()
      }
      seenNid.add(nid)
      let patientId = note.patientId
      if (patientId && !patientIds.has(patientId)) {
        dirty = true
        patientId = ''
      }
      const type = sanitizeNoteType(note.type)
      if (type !== note.type) dirty = true
      const status = sanitizeNoteStatus(note.status)
      if (status !== note.status) dirty = true
      notes.push({
        ...note,
        id: nid,
        patientId,
        type,
        status,
      })
    }
    p[uid] = patients
    n[uid] = notes
  }
  return { patientsByUser: p, notesByUser: n, dirty }
}

/**
 * Vollständige Reparatur nach dem Zusammenführen aller Quellen (vor Admin-Fallback).
 * @param {unknown} usersIn
 * @param {unknown} patientsIn
 * @param {unknown} notesIn
 * @returns {{ users: import('./types.js').AppUser[], patientsByUser: Record<string, import('./types.js').Patient[]>, notesByUser: Record<string, import('./types.js').Note[]>, dirty: boolean }}
 */
export const repairLoadedAppData = (usersIn, patientsIn, notesIn) => {
  let dirty = false
  const filtered = filterCoherentUsers(usersIn)
  let users = filtered.users
  if (filtered.dirty) dirty = true

  let patientsByUser = /** @type {Record<string, import('./types.js').Patient[]>} */ (
    coerceToByUserArrays(patientsIn)
  )
  let notesByUser = /** @type {Record<string, import('./types.js').Note[]>} */ (
    coerceToByUserArrays(notesIn)
  )
  if (patientsIn && typeof patientsIn === 'object' && !Array.isArray(patientsIn)) {
    for (const k of Object.keys(patientsIn)) {
      if (!Array.isArray(/** @type {Record<string, unknown>} */ (patientsIn)[k])) dirty = true
    }
  }
  if (notesIn && typeof notesIn === 'object' && !Array.isArray(notesIn)) {
    for (const k of Object.keys(notesIn)) {
      if (!Array.isArray(/** @type {Record<string, unknown>} */ (notesIn)[k])) dirty = true
    }
  }

  const dup = repairDuplicateUserIds(users, patientsByUser, notesByUser)
  users = dup.users
  patientsByUser = dup.patientsByUser
  notesByUser = dup.notesByUser
  if (dup.dirty) dirty = true

  const buckets = repairPerUserBuckets(users, patientsByUser, notesByUser)
  patientsByUser = buckets.patientsByUser
  notesByUser = buckets.notesByUser
  if (buckets.dirty) dirty = true

  return { users, patientsByUser, notesByUser, dirty }
}

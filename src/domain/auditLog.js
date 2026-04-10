import { createId } from '../storage/id.js'
import { NOTE_STATUS_LABELS } from './noteStatus.js'

export const AUDIT_ACTION = Object.freeze({
  PATIENT_CREATED: 'patient_created',
  NOTE_CREATED: 'note_created',
  NOTE_STATUS_CHANGED: 'note_status_changed',
  NOTE_DELETED: 'note_deleted',
})

const VALID_ACTIONS = new Set(Object.values(AUDIT_ACTION))

/** Max. Einträge pro Patient (localStorage) */
export const MAX_AUDIT_ENTRIES_PER_PATIENT = 400

/**
 * @param {unknown} action
 * @returns {keyof typeof AUDIT_ACTION | 'unknown'}
 */
export const sanitizeAuditAction = (action) => {
  if (typeof action === 'string' && VALID_ACTIONS.has(action)) return /** @type {any} */ (action)
  return 'unknown'
}

/**
 * @param {Object} p
 * @param {string} p.userId
 * @param {string} p.username
 * @param {string} p.action
 * @param {string} [p.noteId]
 * @param {string} [p.noteTitle]
 * @param {Record<string, unknown>} [p.meta]
 */
export const createAuditEntry = ({ userId, username, action, noteId, noteTitle, meta }) => ({
  id: createId(),
  at: new Date().toISOString(),
  userId: userId || '',
  username: username || 'Unbekannt',
  action: typeof action === 'string' && VALID_ACTIONS.has(action) ? action : 'unknown',
  noteId: noteId || '',
  noteTitle: noteTitle || '',
  meta: meta && typeof meta === 'object' ? meta : undefined,
})

/**
 * @param {string} action
 * @param {Record<string, unknown> | undefined} meta
 * @returns {string}
 */
export const describeAuditAction = (action, meta) => {
  switch (action) {
    case AUDIT_ACTION.PATIENT_CREATED:
      return 'Patient angelegt'
    case AUDIT_ACTION.NOTE_CREATED:
      return 'Notiz erstellt'
    case AUDIT_ACTION.NOTE_DELETED:
      return 'Notiz gelöscht'
    case AUDIT_ACTION.NOTE_STATUS_CHANGED: {
      const from = meta?.fromStatus != null ? String(meta.fromStatus) : ''
      const to = meta?.toStatus != null ? String(meta.toStatus) : ''
      const fromL = from ? NOTE_STATUS_LABELS[from] || from : '?'
      const toL = to ? NOTE_STATUS_LABELS[to] || to : '?'
      return `Status geändert: ${fromL} → ${toL}`
    }
    default:
      if (action === 'unknown') return 'Unbekanntes Ereignis'
      return action ? String(action) : 'Ereignis'
  }
}

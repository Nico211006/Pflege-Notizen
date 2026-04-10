/** @typedef {'open' | 'done' | 'postponed' | 'cancelled' | 'awaiting'} NoteStatus */

export const NOTE_STATUS = Object.freeze({
  OPEN: 'open',
  DONE: 'done',
  POSTPONED: 'postponed',
  CANCELLED: 'cancelled',
  AWAITING: 'awaiting',
})

/** Reihenfolge für Auswahllisten */
export const NOTE_STATUS_OPTIONS = Object.freeze([
  NOTE_STATUS.OPEN,
  NOTE_STATUS.AWAITING,
  NOTE_STATUS.POSTPONED,
  NOTE_STATUS.DONE,
  NOTE_STATUS.CANCELLED,
])

/** @type {Record<NoteStatus, string>} */
export const NOTE_STATUS_LABELS = Object.freeze({
  open: 'Offen',
  done: 'Erledigt',
  postponed: 'Verschoben',
  cancelled: 'Abgebrochen',
  awaiting: 'Rückmeldung ausstehend',
})

const VALID = new Set(NOTE_STATUS_OPTIONS)

/**
 * @param {unknown} raw
 * @returns {NoteStatus}
 */
export const sanitizeNoteStatus = (raw) => {
  if (raw == null || raw === '') return NOTE_STATUS.OPEN
  const s = typeof raw === 'string' ? raw.trim() : String(raw)
  if (VALID.has(s)) return /** @type {NoteStatus} */ (s)
  const lower = s.toLowerCase()
  if (VALID.has(lower)) return /** @type {NoteStatus} */ (lower)
  if (lower === 'erledigt' || lower === 'closed' || lower === 'complete') return NOTE_STATUS.DONE
  if (lower === 'abgebrochen' || lower === 'canceled') return NOTE_STATUS.CANCELLED
  if (lower === 'verschoben' || lower === 'deferred') return NOTE_STATUS.POSTPONED
  if (lower === 'wartet' || lower === 'pending_feedback' || lower === 'rueckmeldung') return NOTE_STATUS.AWAITING
  return NOTE_STATUS.OPEN
}

/**
 * @param {NoteStatus} status
 * @returns {boolean}
 */
export const isTerminalNoteStatus = (status) =>
  status === NOTE_STATUS.DONE || status === NOTE_STATUS.CANCELLED

/**
 * Zählt für Patienten-Badge „offene“ Arbeit (nicht erledigt / nicht abgebrochen).
 * @param {NoteStatus} status
 * @returns {boolean}
 */
export const countsAsActiveNote = (status) => !isTerminalNoteStatus(status)

/**
 * Lokales Kalenderdatum YYYY-MM-DD
 * @param {Date} d
 */
const toLocalYmd = (d) => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * @param {string | undefined | null} dueDateStr
 * @returns {string | null}
 */
export const dueYmdFromNote = (dueDateStr) => {
  if (dueDateStr == null || typeof dueDateStr !== 'string') return null
  const s = dueDateStr.trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const t = Date.parse(s)
  if (Number.isNaN(t)) return null
  return toLocalYmd(new Date(t))
}

/**
 * @param {string | undefined | null} dueDateStr
 * @returns {'none' | 'overdue' | 'today' | 'future'}
 */
export const getDueUrgency = (dueDateStr) => {
  const ymd = dueYmdFromNote(dueDateStr)
  if (!ymd) return 'none'
  const today = toLocalYmd(new Date())
  if (ymd < today) return 'overdue'
  if (ymd === today) return 'today'
  return 'future'
}

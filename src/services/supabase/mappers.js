/**
 * DB-Zeilen (snake_case) ↔ App-Objekte (camelCase)
 */

/**
 * @param {Record<string, unknown>} row
 */
export const rowToPatient = (row) => {
  if (!row || typeof row !== 'object') return null
  const tasks = Array.isArray(row.tasks) ? row.tasks : []
  const auditLog = Array.isArray(row.audit_log) ? row.audit_log : []
  return {
    id: String(row.id ?? ''),
    displayName: String(row.display_name ?? ''),
    tasks,
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    auditLog,
    deletedAt: row.deleted_at ? String(row.deleted_at) : '',
    sortIndex: typeof row.sort_index === 'number' ? row.sort_index : 0,
  }
}

/** @param {object} p @param {string} userId */
export const patientToRow = (p, userId) => ({
  id: p.id,
  user_id: userId,
  display_name: p.displayName || '',
  tasks: Array.isArray(p.tasks) ? p.tasks : [],
  audit_log: Array.isArray(p.auditLog) ? p.auditLog : [],
  created_at: p.createdAt || new Date().toISOString(),
  deleted_at: p.deletedAt && String(p.deletedAt).trim() ? p.deletedAt : null,
  sort_index: typeof p.sortIndex === 'number' ? p.sortIndex : 0,
})

/**
 * @param {Record<string, unknown>} row
 */
export const rowToNote = (row) => {
  if (!row || typeof row !== 'object') return null
  const bullets = Array.isArray(row.bullets) ? row.bullets : []
  return {
    id: String(row.id ?? ''),
    patientId: String(row.patient_id ?? ''),
    type: String(row.type ?? ''),
    title: String(row.title ?? ''),
    bullets,
    status: String(row.status ?? 'open'),
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
    createdByUserId: row.created_by_user_id != null ? String(row.created_by_user_id) : '',
    createdByUsername: String(row.created_by_username ?? ''),
    updatedByUserId: row.updated_by_user_id != null ? String(row.updated_by_user_id) : '',
    updatedByUsername: String(row.updated_by_username ?? ''),
    dueDate: String(row.due_date ?? ''),
    deletedAt: row.deleted_at ? String(row.deleted_at) : '',
  }
}

/** @param {object} n @param {string} userId */
export const noteToRow = (n, userId) => ({
  id: n.id,
  user_id: userId,
  patient_id: n.patientId,
  type: n.type || '',
  title: n.title || '',
  bullets: Array.isArray(n.bullets) ? n.bullets : [],
  status: n.status || 'open',
  created_at: n.createdAt || new Date().toISOString(),
  updated_at: n.updatedAt || n.createdAt || new Date().toISOString(),
  created_by_user_id: n.createdByUserId || null,
  created_by_username: n.createdByUsername || '',
  updated_by_user_id: n.updatedByUserId || null,
  updated_by_username: n.updatedByUsername || '',
  due_date: n.dueDate || '',
  deleted_at: n.deletedAt && String(n.deletedAt).trim() ? n.deletedAt : null,
})

/**
 * @param {Record<string, unknown>} row
 */
export const rowToProfileUser = (row) => {
  if (!row || typeof row !== 'object') return null
  return {
    id: String(row.id ?? ''),
    username: String(row.username ?? ''),
    role: row.role === 'admin' ? 'admin' : 'user',
    isActive: row.is_active !== false,
    passwordHash: '',
    legacyPassword: '',
  }
}

/**
 * @param {Record<string, unknown>} row
 */
export const rowToActivityEntry = (row) => ({
  id: String(row.id ?? ''),
  at: row.at ? String(row.at) : new Date().toISOString(),
  action: String(row.action ?? 'unknown'),
  username: String(row.actor_username ?? ''),
  patientId: String(row.patient_id ?? ''),
  patientName: String(row.patient_name ?? ''),
  noteId: String(row.note_id ?? ''),
  noteTitle: String(row.note_title ?? ''),
  noteType: String(row.note_type ?? ''),
})

/**
 * Öffentliche API für Persistenz und Hilfsfunktionen.
 */
export { createId } from './id.js'
export {
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_PASSWORD_HASH,
  DEFAULT_ADMIN_USERNAME,
  ensureDefaultAdminAccount,
} from './admin.js'
export { LAST_EXPORT_KEY, SESSION_KEY, STORAGE_NOTES, STORAGE_PATIENTS, STORAGE_USERS } from './keys.js'
export { loadAppData, saveAppData, safeParseJson } from './persistence.js'
export { repairLoadedAppData, safeCall } from './repair.js'
export { sanitizeIsoDate } from './normalize.js'
export { normalizeNote, normalizePatient } from './normalize.js'

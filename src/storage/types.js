/**
 * Zentrale Typ-Dokumentation (JSDoc). Laufzeit: reines JavaScript.
 *
 * @typedef {'admin' | 'user'} UserRole
 *
 * @typedef {Object} AppUser
 * @property {string} id
 * @property {string} username
 * @property {UserRole} role
 * @property {string} passwordHash Lowercase-Hex SHA-256, leer wenn nur Legacy
 * @property {string} legacyPassword Klartext-Passwort nur während Migration
 * @property {boolean} [isActive] false = deaktiviert
 *
 * @typedef {Object} PatientAuditEntry
 * @property {string} id
 * @property {string} at ISO
 * @property {string} userId
 * @property {string} username Anzeigename zum Zeitpunkt des Eintrags
 * @property {string} action
 * @property {string} [noteId]
 * @property {string} [noteTitle]
 * @property {Record<string, unknown>} [meta]
 *
 * @typedef {Object} Patient
 * @property {string} id
 * @property {string} displayName
 * @property {string[]} tasks
 * @property {string} createdAt ISO
 * @property {PatientAuditEntry[]} [auditLog]
 * @property {string} [deletedAt] ISO im Papierkorb, sonst leer/undefined
 *
 * @typedef {Object} Note
 * @property {string} id
 * @property {string} patientId
 * @property {string} type
 * @property {string} title
 * @property {string[]} bullets
 * @property {'open' | 'done' | 'postponed' | 'cancelled' | 'awaiting'} status
 * @property {string} createdAt ISO
 * @property {string} updatedAt ISO
 * @property {string} createdByUserId
 * @property {string} createdByUsername
 * @property {string} updatedByUserId
 * @property {string} updatedByUsername
 * @property {string} dueDate ISO oder leer
 * @property {string} [deletedAt] ISO im Papierkorb, sonst leer/undefined
 *
 * @typedef {Object} UsersFileEnvelope
 * @property {number} v
 * @property {AppUser[]} users
 *
 * @typedef {Object} ByUserFileEnvelope
 * @property {number} v
 * @property {Record<string, Patient[] | Note[]>} byUserId
 *
 * @typedef {Object} AppData
 * @property {AppUser[]} users
 * @property {Record<string, Patient[]>} patientsByUser
 * @property {Record<string, Note[]>} notesByUser
 */

export {}

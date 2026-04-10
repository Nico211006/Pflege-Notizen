/**
 * Standard-Admin und Mindest-Invarianten.
 * @import './types.js'
 */
import { createId } from './id.js'

export const DEFAULT_ADMIN_USERNAME = 'AdminNico'
export const DEFAULT_ADMIN_PASSWORD = 'ILoveJosi2110!'
export const DEFAULT_ADMIN_PASSWORD_HASH =
  '740b588e0698bc5527f1bdd7f44d5590e7e16698bce4320febba9f2a5a8a93d2'

/**
 * @param {import('./types.js').AppUser[]} users
 * @param {Record<string, import('./types.js').Patient[]>} patientsByUser
 * @param {Record<string, import('./types.js').Note[]>} notesByUser
 */
export const ensureDefaultAdminAccount = (users, patientsByUser, notesByUser) => {
  const list = Array.isArray(users) ? users : []
  const nextUsers = list.map((u) => ({ ...u }))
  let p = { ...patientsByUser }
  let n = { ...notesByUser }

  const adminIdx = nextUsers.findIndex(
    (u) => u.username.toLowerCase() === DEFAULT_ADMIN_USERNAME.toLowerCase(),
  )

  if (adminIdx === -1) {
    const id = createId()
    nextUsers.push({
      id,
      username: DEFAULT_ADMIN_USERNAME,
      role: 'admin',
      isActive: true,
      passwordHash: DEFAULT_ADMIN_PASSWORD_HASH,
      legacyPassword: '',
    })
    p[id] = p[id] ?? []
    n[id] = n[id] ?? []
  } else {
    const u = nextUsers[adminIdx]
    u.role = 'admin'
    u.isActive = true
    u.passwordHash = DEFAULT_ADMIN_PASSWORD_HASH
    u.legacyPassword = ''
    p[u.id] = Array.isArray(p[u.id]) ? p[u.id] : []
    n[u.id] = Array.isArray(n[u.id]) ? n[u.id] : []
  }

  if (!nextUsers.some((x) => x.role === 'admin') && nextUsers[0]) {
    nextUsers[0] = { ...nextUsers[0], role: 'admin', isActive: true }
  }

  return { users: nextUsers, patientsByUser: p, notesByUser: n }
}

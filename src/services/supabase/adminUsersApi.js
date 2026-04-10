import { getSupabase } from '../../lib/supabaseClient.js'
import { usernameToEmail } from './usernameEmail.js'

/**
 * @param {{ username: string, password: string, role: string }} params
 */
export async function adminCreateUser({ username, password, role }) {
  const supabase = getSupabase()
  const { data, error } = await supabase.functions.invoke('admin-users', {
    body: {
      action: 'create',
      username,
      password,
      role: role === 'admin' ? 'admin' : 'user',
    },
  })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * @param {{
 *   userId: string
 *   username?: string
 *   role?: string
 *   isActive?: boolean
 *   password?: string
 * }} params
 */
export async function adminUpdateUser(params) {
  const supabase = getSupabase()
  const body = {
    action: 'update',
    userId: params.userId,
    ...(params.username != null ? { username: params.username } : {}),
    ...(params.role != null ? { role: params.role } : {}),
    ...(params.isActive != null ? { isActive: params.isActive } : {}),
    ...(params.password ? { password: params.password } : {}),
  }
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * Nur für Hinweise / Debugging (E-Mail, die Supabase Auth nutzt)
 */
export const previewLoginEmail = (username) => usernameToEmail(username)

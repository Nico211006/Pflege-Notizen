import { createClient } from '@supabase/supabase-js'
import { getSupabaseCredentials } from '../config/appMode.js'

/** @type {import('@supabase/supabase-js').SupabaseClient | null} */
let client = null
/** @type {string} */
let lastUrl = ''

export const isSupabaseConfigured = () => {
  const { url, anonKey } = getSupabaseCredentials()
  return Boolean(url && anonKey)
}

/**
 * @returns {import('@supabase/supabase-js').SupabaseClient}
 */
export const getSupabase = () => {
  const { url, anonKey } = getSupabaseCredentials()
  if (!url || !anonKey) {
    throw new Error('Supabase ist nicht konfiguriert (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).')
  }
  if (!client || lastUrl !== url) {
    client = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
    lastUrl = url
  }
  return client
}

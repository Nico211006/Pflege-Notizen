/**
 * Erkennung Cloud vs. lokal (nur Vite-Env zum Build-/Deploy-Zeitpunkt).
 * PC und Handy nutzen dieselbe Datenquelle nur, wenn beide dieselbe gebaute App
 * mit denselben VITE_SUPABASE_* Werten laden (z. B. dieselbe Website-URL).
 */

const trim = (v) => (typeof v === 'string' ? v.trim() : '')

export const getSupabaseCredentials = () => ({
  url: trim(import.meta.env.VITE_SUPABASE_URL),
  anonKey: trim(import.meta.env.VITE_SUPABASE_ANON_KEY),
})

/** @returns {boolean} */
export const isCloudMode = () => {
  const { url, anonKey } = getSupabaseCredentials()
  return Boolean(url && anonKey)
}

/**
 * Nur eine der beiden Supabase-Variablen gesetzt → weder sauberer Cloud- noch klarer Lokalmodus.
 * Verhindert stillen Fallback auf localStorage, obwohl teilweise „online“ konfiguriert wurde.
 */
export const isIncompleteSupabaseEnv = () => {
  const { url, anonKey } = getSupabaseCredentials()
  return Boolean(url) !== Boolean(anonKey)
}

/** Host aus der Supabase-URL, z. B. abcxyz.supabase.co (zur Kontrolle auf allen Geräten) */
export const getSupabaseProjectHost = () => {
  const { url } = getSupabaseCredentials()
  if (!url) return ''
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/**
 * Wenn true: ohne vollständige Supabase-Env startet die App nicht im stillen Lokalmodus,
 * sondern zeigt eine Konfigurationsmeldung (sinnvoll für reine Online-Deployments).
 */
export const isSupabaseRequired = () =>
  import.meta.env.VITE_REQUIRE_SUPABASE === 'true' ||
  import.meta.env.VITE_FORCE_SUPABASE === 'true'

export const isBrokenRequiredSupabaseConfig = () => isSupabaseRequired() && !isCloudMode()

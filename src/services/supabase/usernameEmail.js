/**
 * Supabase Auth nutzt E-Mail-Adressen. Wir leiten eine stabile E-Mail aus dem Anmeldenamen ab.
 * Domain muss mit Edge Function AUTH_EMAIL_DOMAIN / VITE_AUTH_EMAIL_DOMAIN übereinstimmen.
 */
export const slugEmailLocalPart = (username) => {
  const s = String(username || '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return s || 'user'
}

export const getAuthEmailDomain = () => {
  const d = String(import.meta.env.VITE_AUTH_EMAIL_DOMAIN || 'pflegenotizen.local').trim().toLowerCase()
  return d || 'pflegenotizen.local'
}

export const usernameToEmail = (username) => {
  const domain = getAuthEmailDomain()
  return `${slugEmailLocalPart(username)}@${domain}`
}

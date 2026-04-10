/**
 * Lesbare Meldungen für Supabase Auth (signInWithPassword etc.)
 * @param {unknown} error
 * @returns {string}
 */
export const mapSupabaseAuthError = (error) => {
  if (!error) return 'Anmeldung fehlgeschlagen.'
  const msg = String(error.message ?? error.msg ?? '')
  const code = String(error.code ?? error.status ?? '')

  if (/invalid[_\s]?login[_\s]?credentials|invalid_credentials|Invalid login credentials/i.test(msg + code)) {
    return 'Falsches Passwort oder unbekannter Anmeldename. Wenn der Benutzer auf dem Handy angelegt wurde: PC und Handy müssen dieselbe installierte/Web-App mit Supabase nutzen – nicht „localhost“ ohne .env und nicht gemischt mit rein lokalem Modus.'
  }
  if (/email_not_confirmed|Email not confirmed/i.test(msg)) {
    return 'E-Mail / Konto noch nicht bestätigt. In Supabase Authentication ggf. „Confirm email“ deaktivieren oder Nutzer bestätigen.'
  }
  if (/user_banned|banned/i.test(msg)) {
    return 'Dieses Benutzerkonto ist gesperrt.'
  }
  if (/too many requests|rate limit|over_request_rate_limit/i.test(msg)) {
    return 'Zu viele Anmeldeversuche. Bitte kurz warten und erneut versuchen.'
  }
  if (/fetch|network|Failed to fetch|NetworkError|Load failed|ECONNREFUSED/i.test(msg)) {
    return 'Keine Verbindung zu Supabase (Netzwerk oder falsche Projekt-URL).'
  }
  return msg || 'Anmeldung fehlgeschlagen.'
}

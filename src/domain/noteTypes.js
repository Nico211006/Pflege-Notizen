/** @typedef {typeof NOTE_TYPES[number]} NoteType */

export const NOTE_TYPES = Object.freeze([
  'Sturz',
  'Arzt',
  'Apotheke',
  'Übergabebuch',
  'Patient abgesagt',
  'Extra Einsatz gewünscht',
  'Angehörige',
  'Medikation',
  'Wunde',
  'Verband',
  'Kontrolle',
  'Termin',
  'Rückruf',
  'Beobachtung',
  'Allgemeines Anliegen',
  'Sonstiges',
])

export const NOTE_TYPE_ALIASES = Object.freeze({
  Uebergabebuch: 'Übergabebuch',
  'Extra Einsatz gewuenscht': 'Extra Einsatz gewünscht',
  Angehoerige: 'Angehörige',
  Rueckruf: 'Rückruf',
})

/** @returns {NoteType} */
export const getDefaultNoteType = () => NOTE_TYPES[0]

const NOTE_TYPES_SET = new Set(NOTE_TYPES)

/**
 * Repariert kaputte oder unbekannte Notiz-Typen aus älteren Daten.
 * @param {unknown} type
 * @returns {NoteType}
 */
export const sanitizeNoteType = (type) => {
  if (typeof type === 'string' && NOTE_TYPES_SET.has(type)) return /** @type {NoteType} */ (type)
  if (typeof type === 'string' && NOTE_TYPE_ALIASES[type]) {
    return /** @type {NoteType} */ (NOTE_TYPE_ALIASES[type])
  }
  return getDefaultNoteType()
}

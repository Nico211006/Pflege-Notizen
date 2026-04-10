import { getSupabase } from '../../lib/supabaseClient.js'
import {
  noteToRow,
  patientToRow,
  rowToActivityEntry,
  rowToNote,
  rowToPatient,
  rowToProfileUser,
} from './mappers.js'

/**
 * @returns {Promise<import('../../storage/types.js').AppUser[]>}
 */
export async function fetchProfiles() {
  const supabase = getSupabase()
  const { data, error } = await supabase.from('profiles').select('*').order('username', { ascending: true })
  if (error) throw error
  return (data || []).map(rowToProfileUser).filter(Boolean)
}

/**
 * @param {string} userId
 */
export async function fetchPatientsForUser(userId) {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('patients')
    .select('*')
    .eq('user_id', userId)
    .order('sort_index', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data || []).map(rowToPatient).filter(Boolean)
}

/**
 * @param {string} userId
 */
export async function fetchNotesForUser(userId) {
  const supabase = getSupabase()
  const { data, error } = await supabase.from('notes').select('*').eq('user_id', userId)
  if (error) throw error
  return (data || []).map(rowToNote).filter(Boolean)
}

/**
 * @param {import('../../storage/types.js').Patient} patient
 * @param {string} userId
 */
export async function upsertPatient(patient, userId) {
  const supabase = getSupabase()
  const row = patientToRow(
    {
      ...patient,
      sortIndex: typeof patient.sortIndex === 'number' ? patient.sortIndex : 0,
    },
    userId,
  )
  const { error } = await supabase.from('patients').upsert(row, { onConflict: 'id' })
  if (error) throw error
}

/**
 * @param {import('../../storage/types.js').Note} note
 * @param {string} userId
 */
export async function upsertNote(note, userId) {
  const supabase = getSupabase()
  const { error } = await supabase.from('notes').upsert(noteToRow(note, userId), { onConflict: 'id' })
  if (error) throw error
}

/**
 * @param {string} patientId
 */
export async function deletePatientCascade(patientId) {
  const supabase = getSupabase()
  const { error } = await supabase.from('patients').delete().eq('id', patientId)
  if (error) throw error
}

/**
 * @param {string} noteId
 */
export async function deleteNoteHard(noteId) {
  const supabase = getSupabase()
  const { error } = await supabase.from('notes').delete().eq('id', noteId)
  if (error) throw error
}

/**
 * @param {object} payload
 */
export async function insertUserActivityRow(payload) {
  const supabase = getSupabase()
  const { error } = await supabase.from('user_activity').insert({
    id: payload.id,
    user_id: payload.userId,
    at: payload.at || new Date().toISOString(),
    action: payload.action,
    actor_username: payload.username || '',
    patient_id: payload.patientId || '',
    patient_name: payload.patientName || '',
    note_id: payload.noteId || '',
    note_title: payload.noteTitle || '',
    note_type: payload.noteType || '',
  })
  if (error) throw error
}

/**
 * Admin: alle Aktivitätszeilen (RLS)
 * @returns {Promise<{ entry: ReturnType<typeof rowToActivityEntry>, userId: string }[]>}
 */
export async function fetchAllUserActivity() {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('user_activity')
    .select('*')
    .order('at', { ascending: false })
    .limit(8000)
  if (error) throw error
  return (data || []).map((row) => ({
    userId: String(row.user_id ?? ''),
    entry: rowToActivityEntry(row),
  }))
}

/**
 * @param {string} userId
 * @param {string[]} orderedPatientIds
 */
export async function savePatientSortOrder(userId, orderedPatientIds) {
  const supabase = getSupabase()
  const results = await Promise.all(
    orderedPatientIds.map((id, idx) =>
      supabase.from('patients').update({ sort_index: idx }).eq('id', id).eq('user_id', userId),
    ),
  )
  for (const r of results) {
    if (r.error) throw r.error
  }
}

/**
 * @param {import('../../storage/types.js').Patient[]} patients
 * @param {import('../../storage/types.js').Note[]} notes
 * @param {string} userId
 */
export async function bulkUpsertPatientsAndNotes(patients, notes, userId) {
  for (const p of patients) {
    await upsertPatient(p, userId)
  }
  for (const n of notes) {
    await upsertNote(n, userId)
  }
}

/**
 * @param {string} userId
 * @param {(rows: import('../../storage/types.js').Patient[]) => void} onData
 */
export function subscribePatients(userId, onData) {
  const supabase = getSupabase()
  const channel = supabase
    .channel(`patients-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'patients', filter: `user_id=eq.${userId}` },
      async () => {
        try {
          const rows = await fetchPatientsForUser(userId)
          onData(rows)
        } catch {
          /* ignore */
        }
      },
    )
    .subscribe()
  return () => {
    supabase.removeChannel(channel)
  }
}

/**
 * @param {string} userId
 * @param {(rows: import('../../storage/types.js').Note[]) => void} onData
 */
export function subscribeNotes(userId, onData) {
  const supabase = getSupabase()
  const channel = supabase
    .channel(`notes-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'notes', filter: `user_id=eq.${userId}` },
      async () => {
        try {
          const rows = await fetchNotesForUser(userId)
          onData(rows)
        } catch {
          /* ignore */
        }
      },
    )
    .subscribe()
  return () => {
    supabase.removeChannel(channel)
  }
}

/**
 * Admin: Profil-Änderungen
 * @param {() => void} onChange
 */
export function subscribeProfiles(onChange) {
  const supabase = getSupabase()
  const channel = supabase
    .channel('profiles-admin')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => onChange())
    .subscribe()
  return () => {
    supabase.removeChannel(channel)
  }
}

/**
 * Admin: neue Log-Zeilen
 * @param {(row: Record<string, unknown>) => void} onInsert
 */
export function subscribeUserActivityInserts(onInsert) {
  const supabase = getSupabase()
  const channel = supabase
    .channel('activity-admin')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_activity' }, (payload) => {
      if (payload.new) onInsert(payload.new)
    })
    .subscribe()
  return () => {
    supabase.removeChannel(channel)
  }
}

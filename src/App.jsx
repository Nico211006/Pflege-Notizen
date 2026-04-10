import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AUDIT_ACTION,
  MAX_AUDIT_ENTRIES_PER_PATIENT,
  createAuditEntry,
  describeAuditAction,
} from './domain/auditLog.js'
import { NOTE_TYPES } from './domain/noteTypes.js'
import {
  NOTE_STATUS,
  NOTE_STATUS_LABELS,
  NOTE_STATUS_OPTIONS,
  countsAsActiveNote,
  getDueUrgency,
  isTerminalNoteStatus,
  sanitizeNoteStatus,
} from './domain/noteStatus.js'
import './App.css'
import {
  createId,
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_PASSWORD_HASH,
  DEFAULT_ADMIN_USERNAME,
  LAST_EXPORT_KEY,
  loadAppData,
  normalizeNote,
  normalizePatient,
  sanitizeIsoDate,
  safeParseJson,
  saveAppData,
  SESSION_KEY,
} from './storage/index.js'
import { isCloudMode, getSupabaseProjectHost } from './config/appMode.js'
import { getSupabase } from './lib/supabaseClient.js'
import { mapSupabaseAuthError } from './lib/mapSupabaseAuthError.js'
import { rowToActivityEntry, rowToProfileUser } from './services/supabase/mappers.js'
import * as sbData from './services/supabase/dataApi.js'
import * as sbAdmin from './services/supabase/adminUsersApi.js'
import { usernameToEmail } from './services/supabase/usernameEmail.js'

const CLOUD = isCloudMode()
const SUPABASE_PROJECT_HOST = getSupabaseProjectHost()

function DataModeBanner({ cloud, host }) {
  if (cloud) {
    return (
      <div className="data-mode-banner data-mode-banner--cloud" role="status">
        <div className="data-mode-banner__title">Datenmodus: Online (Supabase)</div>
        <div className="data-mode-banner__lines">
          <span>
            Projekt-Host: <strong>{host || '—'}</strong>
          </span>
          <span>
            Alle Geräte müssen dieselbe App-URL mit derselben Konfiguration nutzen (nicht einmal localhost ohne .env und
            einmal die Live-Website).
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="data-mode-banner data-mode-banner--local" role="alert">
      <div className="data-mode-banner__title">Datenmodus: Nur dieses Gerät (localStorage)</div>
      <div className="data-mode-banner__lines">
        <span>
          Benutzer, die auf einem anderen Gerät in der <strong>Online-App</strong> angelegt wurden, können sich hier{' '}
          <strong>nicht</strong> anmelden. Nutzen Sie dieselbe gebaute App mit Supabase-Env oder importieren Sie Daten
          per JSON.
        </span>
      </div>
    </div>
  )
}

const BACKUP_REMINDER_DAYS = 7
const INACTIVITY_LOGOUT_MS = 15 * 60 * 1000
const INACTIVITY_WARNING_BEFORE_MS = 60 * 1000
const INACTIVITY_WARNING_AT_MS = INACTIVITY_LOGOUT_MS - INACTIVITY_WARNING_BEFORE_MS

const SORT_OPTIONS = {
  custom: 'Eigene Reihenfolge',
  az: 'A-Z',
}

const USER_ACTIVITY_LOG_KEY = 'pflege-notizen-user-activity-v1'
const MAX_USER_ACTIVITY_ENTRIES_PER_USER = 1500
const LOG_ACTION = Object.freeze({
  LOGIN: 'login',
  LOGOUT: 'logout',
  PATIENT_CREATED: 'patient_created',
  PATIENT_UPDATED: 'patient_updated',
  PATIENT_DELETED: 'patient_deleted',
  PATIENT_RESTORED: 'patient_restored',
  NOTE_CREATED: 'note_created',
  NOTE_UPDATED: 'note_updated',
  NOTE_DONE: 'note_done',
  NOTE_DELETED: 'note_deleted',
  NOTE_RESTORED: 'note_restored',
})
const LOG_ACTION_LABELS = Object.freeze({
  [LOG_ACTION.LOGIN]: 'Login',
  [LOG_ACTION.LOGOUT]: 'Logout',
  [LOG_ACTION.PATIENT_CREATED]: 'Patient erstellt',
  [LOG_ACTION.PATIENT_UPDATED]: 'Patient geändert',
  [LOG_ACTION.PATIENT_DELETED]: 'Patient gelöscht',
  [LOG_ACTION.PATIENT_RESTORED]: 'Patient wiederhergestellt',
  [LOG_ACTION.NOTE_CREATED]: 'Notiz erstellt',
  [LOG_ACTION.NOTE_UPDATED]: 'Notiz geändert',
  [LOG_ACTION.NOTE_DONE]: 'Notiz erledigt',
  [LOG_ACTION.NOTE_DELETED]: 'Notiz gelöscht',
  [LOG_ACTION.NOTE_RESTORED]: 'Notiz wiederhergestellt',
})

const readInitialUserActivityLogByUser = () => {
  const parsed = safeParseJson(localStorage.getItem(USER_ACTIVITY_LOG_KEY))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out = {}
  for (const [userId, entries] of Object.entries(parsed)) {
    if (!userId || !Array.isArray(entries)) continue
    out[userId] = entries
      .filter((e) => e && typeof e === 'object')
      .map((e) => ({
        id: typeof e.id === 'string' && e.id ? e.id : createId(),
        at: sanitizeIsoDate(e.at, new Date().toISOString()),
        action: typeof e.action === 'string' ? e.action : 'unknown',
        username: typeof e.username === 'string' ? e.username : '',
        patientId: typeof e.patientId === 'string' ? e.patientId : '',
        patientName: typeof e.patientName === 'string' ? e.patientName : '',
        noteId: typeof e.noteId === 'string' ? e.noteId : '',
        noteTitle: typeof e.noteTitle === 'string' ? e.noteTitle : '',
        noteType: typeof e.noteType === 'string' ? e.noteType : '',
      }))
      .slice(-MAX_USER_ACTIVITY_ENTRIES_PER_USER)
  }
  return out
}

const sha256Hex = async (value) => {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto (subtle) nicht verfügbar – bitte über http://localhost öffnen, nicht file://')
  }
  const bytes = new TextEncoder().encode(value)
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const getEmptyPatientForm = () => ({ displayName: '', tasks: '' })
const getEmptyNoteForm = () => ({ patientId: '', type: NOTE_TYPES[0], title: '', bullets: '', dueDate: '' })

const formatDateTime = (isoString) => {
  if (!isoString) return '-'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

const formatDate = (dateString) => {
  if (!dateString) return '-'
  const date = new Date(dateString)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(date)
}

/** Ob „Geändert“-Zeile angezeigt wird (echte Folgeänderung nach Erstellung). */
const noteHasMeaningfulUpdate = (note) => {
  const c = new Date(note?.createdAt ?? 0).getTime()
  const u = new Date(note?.updatedAt ?? 0).getTime()
  return !Number.isNaN(u) && !Number.isNaN(c) && u > c + 800
}

const readLastExportMap = () => {
  const raw = localStorage.getItem(LAST_EXPORT_KEY)
  const parsed = safeParseJson(raw)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

const writeLastExportForUser = (userId, isoString) => {
  const map = readLastExportMap()
  map[userId] = isoString
  localStorage.setItem(LAST_EXPORT_KEY, JSON.stringify(map))
}

/** Startet JSON-Download; liefert exportedAt (ISO) für Speicherung des Backup-Zeitpunkts. */
const triggerJsonBackupDownload = (ownerUsername, patientsData, notesData) => {
  const exportedAt = new Date().toISOString()
  const payload = {
    exportedAt,
    ownerUsername,
    patients: patientsData,
    notes: notesData,
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  const day = exportedAt.slice(0, 10)
  anchor.download = `pflege-notizen-backup-${ownerUsername}-${day}.json`
  anchor.click()
  URL.revokeObjectURL(url)
  return exportedAt
}

/** Einmal pro Seitenladung, damit useState-Initialisierer nicht dreimal laden. */
let initialAppDataCache = null
const readInitialAppData = () => {
  if (initialAppDataCache === null) initialAppDataCache = loadAppData()
  return initialAppDataCache
}

function App() {
  const [users, setUsers] = useState(() => (CLOUD ? [] : readInitialAppData().users))
  const [patientsByUser, setPatientsByUser] = useState(() =>
    CLOUD ? {} : readInitialAppData().patientsByUser,
  )
  const [notesByUser, setNotesByUser] = useState(() => (CLOUD ? {} : readInitialAppData().notesByUser))
  const patientsByUserRef = useRef(patientsByUser)
  const notesByUserRef = useRef(notesByUser)
  const [currentUserId, setCurrentUserId] = useState(() => localStorage.getItem(SESSION_KEY) || '')
  const [patients, setPatients] = useState([])
  const [notes, setNotes] = useState([])
  const [patientForm, setPatientForm] = useState(getEmptyPatientForm())
  const [noteForm, setNoteForm] = useState(getEmptyNoteForm())
  const [search, setSearch] = useState('')
  const [sortMode, setSortMode] = useState('custom')
  const [activePatientId, setActivePatientId] = useState('')
  const [notesModalOpen, setNotesModalOpen] = useState(false)
  const [modalPatientId, setModalPatientId] = useState('')
  const [discreteMode, setDiscreteMode] = useState(false)
  const [authForm, setAuthForm] = useState({ username: '', password: '' })
  const [adminUserForm, setAdminUserForm] = useState({ username: '', password: '', role: 'user' })
  const [expandedUserId, setExpandedUserId] = useState('')
  const [userEditForm, setUserEditForm] = useState({
    username: '',
    role: 'user',
    newPassword: '',
    confirmPassword: '',
  })
  const [adminLogOpen, setAdminLogOpen] = useState(false)
  const [expandedLogUserId, setExpandedLogUserId] = useState('')
  const [logSearch, setLogSearch] = useState('')
  const [logActionFilter, setLogActionFilter] = useState('all')
  const [logTimeFilter, setLogTimeFilter] = useState('all')
  const [userActivityLogByUser, setUserActivityLogByUser] = useState(() =>
    CLOUD ? {} : readInitialUserActivityLogByUser(),
  )
  const [lastExportAtState, setLastExportAtState] = useState(null)
  const [inactivityWarningVisible, setInactivityWarningVisible] = useState(false)
  const [authReady, setAuthReady] = useState(!CLOUD)
  const [cloudError, setCloudError] = useState(null)
  const [authGateMessage, setAuthGateMessage] = useState('')
  const [online, setOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const fileInputRef = useRef(null)
  const searchInputRef = useRef(null)
  const keyboardNavRef = useRef({
    sortedPatients: [],
    modalPatientsSorted: [],
    activePatientId: '',
    modalPatientId: '',
    notesModalOpen: false,
  })
  const inactivityWarningTimerRef = useRef(null)
  const inactivityLogoutTimerRef = useRef(null)

  patientsByUserRef.current = patientsByUser
  notesByUserRef.current = notesByUser

  const currentUser = useMemo(
    () => users.find((user) => user.id === currentUserId) || null,
    [users, currentUserId],
  )
  const isAdmin = currentUser?.role === 'admin'
  const isUserActive = (user) => user?.isActive !== false

  const appendPatientAuditEntry = useCallback(
    (patientId, fields) => {
      if (!patientId || !currentUserId || !currentUser) return
      const entry = createAuditEntry({
        userId: currentUserId,
        username: currentUser.username,
        ...fields,
      })
      setPatients((current) =>
        current.map((p) => {
          if (p.id !== patientId) return p
          const log = Array.isArray(p.auditLog) ? p.auditLog : []
          const nextPatient = { ...p, auditLog: [...log, entry].slice(-MAX_AUDIT_ENTRIES_PER_PATIENT) }
          if (CLOUD) {
            queueMicrotask(() =>
              sbData.upsertPatient(nextPatient, currentUserId).catch((err) => {
                setCloudError(err?.message || String(err))
              }),
            )
          }
          return nextPatient
        }),
      )
    },
    [currentUserId, currentUser],
  )
  const appendUserActivityEntry = useCallback((entry) => {
    const userId = entry?.userId
    if (!userId || typeof userId !== 'string') return
    const next = {
      id: createId(),
      at: new Date().toISOString(),
      action: typeof entry.action === 'string' ? entry.action : 'unknown',
      username: entry.username || '',
      patientId: entry.patientId || '',
      patientName: entry.patientName || '',
      noteId: entry.noteId || '',
      noteTitle: entry.noteTitle || '',
      noteType: entry.noteType || '',
    }
    setUserActivityLogByUser((prev) => {
      const list = Array.isArray(prev[userId]) ? prev[userId] : []
      return { ...prev, [userId]: [...list, next].slice(-MAX_USER_ACTIVITY_ENTRIES_PER_USER) }
    })
    if (CLOUD) {
      sbData
        .insertUserActivityRow({
          id: next.id,
          userId,
          at: next.at,
          action: next.action,
          username: next.username,
          patientId: next.patientId,
          patientName: next.patientName,
          noteId: next.noteId,
          noteTitle: next.noteTitle,
          noteType: next.noteType,
        })
        .catch((err) => {
          setCloudError(err?.message || String(err))
        })
    }
  }, [])

  const backupReminder = useMemo(() => {
    if (!lastExportAtState) return 'never'
    const t = new Date(lastExportAtState).getTime()
    if (Number.isNaN(t)) return 'never'
    const days = (Date.now() - t) / (86400 * 1000)
    if (days > BACKUP_REMINDER_DAYS) return 'stale'
    return null
  }, [lastExportAtState])

  const recordExportTimestamp = (userId, isoString) => {
    writeLastExportForUser(userId, isoString)
    if (userId === currentUserId) setLastExportAtState(isoString)
  }

  useEffect(() => {
    if (!currentUserId) {
      setLastExportAtState(null)
      return
    }
    const map = readLastExportMap()
    setLastExportAtState(map[currentUserId] || null)
  }, [currentUserId])

  useEffect(() => {
    if (CLOUD) return
    saveAppData(users, patientsByUser, notesByUser)
  }, [users, patientsByUser, notesByUser])

  useEffect(() => {
    if (CLOUD) return
    try {
      localStorage.setItem(USER_ACTIVITY_LOG_KEY, JSON.stringify(userActivityLogByUser))
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[Pflege-Notizen] Aktivitätslog konnte nicht gespeichert werden.', e)
    }
  }, [userActivityLogByUser])

  useEffect(() => {
    if (CLOUD) return
    const needsMigration = users.some((u) => !u.passwordHash && u.legacyPassword)
    if (!needsMigration) return
    let cancelled = false
    const migratePasswords = async () => {
      const upgraded = await Promise.all(
        users.map(async (u) => {
          if (u.passwordHash || !u.legacyPassword) return u
          const passwordHash = await sha256Hex(u.legacyPassword)
          return { ...u, passwordHash, legacyPassword: '' }
        }),
      )
      if (!cancelled) {
        setUsers(upgraded)
      }
    }
    migratePasswords()
    return () => {
      cancelled = true
    }
  }, [users])

  useEffect(() => {
    if (CLOUD) return
    if (currentUserId) localStorage.setItem(SESSION_KEY, currentUserId)
    else localStorage.removeItem(SESSION_KEY)
  }, [currentUserId])

  useEffect(() => {
    const on = () => {
      setOnline(true)
      setCloudError(null)
    }
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  useEffect(() => {
    if (!CLOUD) return
    setAuthReady(false)
    const supabase = getSupabase()
    let cancelled = false

    const hydrate = async (session) => {
      if (!session?.user) {
        if (!cancelled) {
          setCurrentUserId('')
          setUsers([])
          setPatients([])
          setNotes([])
          setUserActivityLogByUser({})
          setCloudError(null)
          setAuthReady(true)
        }
        return
      }
      const uid = session.user.id
      try {
        setCloudError(null)
        setAuthGateMessage('')
        const { data: profile, error: pe } = await supabase.from('profiles').select('*').eq('id', uid).single()
        if (pe || !profile) {
          await supabase.auth.signOut()
          if (!cancelled) {
            const msg =
              'Profil fehlt: Für dieses Konto gibt es keinen Eintrag in der Tabelle „profiles“. Bitte Administrator oder Supabase-Trigger prüfen.'
            setAuthGateMessage(msg)
            setCloudError(msg)
            setAuthReady(true)
          }
          return
        }
        if (!profile.is_active) {
          await supabase.auth.signOut()
          if (!cancelled) {
            const msg = 'Dieser Benutzer ist deaktiviert und kann sich nicht anmelden.'
            setAuthGateMessage(msg)
            alert(msg)
            setAuthReady(true)
          }
          return
        }
        const me = rowToProfileUser(profile)
        if (!me) {
          await supabase.auth.signOut()
          if (!cancelled) {
            const msg = 'Profil konnte nicht gelesen werden.'
            setAuthGateMessage(msg)
            setAuthReady(true)
          }
          return
        }
        if (me.role === 'admin') {
          const list = await sbData.fetchProfiles()
          const acts = await sbData.fetchAllUserActivity()
          const grouped = {}
          for (const { userId: actorId, entry } of acts) {
            if (!actorId) continue
            if (!grouped[actorId]) grouped[actorId] = []
            grouped[actorId].push(entry)
          }
          if (!cancelled) {
            setUsers(list)
            setCurrentUserId(uid)
            setPatients([])
            setNotes([])
            setUserActivityLogByUser(grouped)
          }
        } else {
          const [p, n] = await Promise.all([sbData.fetchPatientsForUser(uid), sbData.fetchNotesForUser(uid)])
          if (!cancelled) {
            setUsers([me])
            setCurrentUserId(uid)
            setPatients(p)
            setNotes(n)
          }
        }
      } catch (err) {
        if (!cancelled) setCloudError(err?.message || String(err))
      } finally {
        if (!cancelled) setAuthReady(true)
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!cancelled) void hydrate(session)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!cancelled) void hydrate(session)
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!CLOUD || !currentUserId || !currentUser) return undefined
    if (currentUser.role === 'admin') {
      const unSubP = sbData.subscribeProfiles(async () => {
        try {
          const list = await sbData.fetchProfiles()
          setUsers(list)
        } catch (e) {
          setCloudError(e?.message || String(e))
        }
      })
      const unSubA = sbData.subscribeUserActivityInserts((row) => {
        const uid = String(row.user_id ?? '')
        if (!uid) return
        const entry = rowToActivityEntry(row)
        setUserActivityLogByUser((prev) => {
          const list = prev[uid] || []
          if (list.some((x) => x.id === entry.id)) return prev
          return { ...prev, [uid]: [...list, entry].slice(-MAX_USER_ACTIVITY_ENTRIES_PER_USER) }
        })
      })
      return () => {
        unSubP()
        unSubA()
      }
    }
    const unP = sbData.subscribePatients(currentUserId, (rows) => setPatients(rows))
    const unN = sbData.subscribeNotes(currentUserId, (rows) => setNotes(rows))
    return () => {
      unP()
      unN()
    }
  }, [currentUserId, currentUser])

  /**
   * Patienten/Notizen nur aus der Persistenz-Map laden, wenn sich der angemeldete Benutzer ändert.
   * NICHT bei jedem Update von patientsByUser/notesByUser (das schreibt der Persist-Effekt nach lokalen Änderungen) —
   * sonst entsteht eine Schleife: Map-Update → setPatients → … → Map-Update → kurz veralteter Bucket → Flackern.
   */
  useEffect(() => {
    if (!currentUserId) {
      setPatients([])
      setNotes([])
      setActivePatientId('')
      setModalPatientId('')
      setNoteForm(getEmptyNoteForm())
      setNotesModalOpen(false)
      return
    }
    if (CLOUD) return
    const p = patientsByUserRef.current[currentUserId]
    const n = notesByUserRef.current[currentUserId]
    setPatients(Array.isArray(p) ? p : [])
    setNotes(Array.isArray(n) ? n : [])
  }, [currentUserId])

  useEffect(() => {
    if (!currentUserId || CLOUD) return
    setPatientsByUser((prev) => ({ ...prev, [currentUserId]: patients }))
    setNotesByUser((prev) => ({ ...prev, [currentUserId]: notes }))
  }, [patients, notes, currentUserId])

  /** Auswahl nur anpassen, wenn der gewählte Patient nicht mehr in der Liste existiert (z. B. Import). */
  useEffect(() => {
    if (!currentUserId) return
    const exists = (id) => patients.some((p) => p && p.id === id && !p.deletedAt)
    if (activePatientId && !exists(activePatientId)) setActivePatientId('')
    if (modalPatientId && !exists(modalPatientId)) setModalPatientId('')
    if (noteForm.patientId && !exists(noteForm.patientId)) {
      setNoteForm((prev) => (prev.patientId && !exists(prev.patientId) ? { ...prev, patientId: '' } : prev))
    }
  }, [patients, currentUserId, activePatientId, modalPatientId, noteForm.patientId])

  const patientsSafe = useMemo(
    () =>
      Array.isArray(patients)
        ? patients.filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id)
        : [],
    [patients],
  )
  const activePatients = useMemo(() => patientsSafe.filter((p) => !p.deletedAt), [patientsSafe])
  const trashedPatients = useMemo(() => patientsSafe.filter((p) => !!p.deletedAt), [patientsSafe])
  const activeNotes = useMemo(
    () => (Array.isArray(notes) ? notes.filter((n) => n && typeof n === 'object' && n.id && !n.deletedAt) : []),
    [notes],
  )
  const trashedNotes = useMemo(
    () => (Array.isArray(notes) ? notes.filter((n) => n && typeof n === 'object' && n.id && !!n.deletedAt) : []),
    [notes],
  )

  const patientMap = useMemo(() => {
    const m = new Map()
    if (!Array.isArray(activePatients)) return m
    for (const p of activePatients) {
      if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) continue
      m.set(p.id, p)
    }
    return m
  }, [activePatients])

  const visiblePatientIds = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return null
    const byPatient = activePatients
      .filter((p) => p && typeof p === 'object')
      .filter((p) =>
        [p.displayName, ...(Array.isArray(p.tasks) ? p.tasks : [])].join(' ').toLowerCase().includes(q),
      )
      .map((p) => p.id)
      .filter(Boolean)
    const byNotes = activeNotes
      .filter((n) => n && typeof n === 'object')
      .filter((n) => {
        const st = sanitizeNoteStatus(n.status)
        const statusLabel = NOTE_STATUS_LABELS[st] || ''
        return [n.type, n.title, ...(Array.isArray(n.bullets) ? n.bullets : []), n.dueDate, n.createdAt, statusLabel]
          .join(' ')
          .toLowerCase()
          .includes(q)
      })
      .map((n) => n.patientId)
      .filter(Boolean)
    return new Set([...byPatient, ...byNotes])
  }, [search, activePatients, activeNotes])

  const sortedPatients = useMemo(() => {
    const list = activePatients
    const filtered = visiblePatientIds ? list.filter((p) => visiblePatientIds.has(p.id)) : [...list]
    if (sortMode === 'az') {
      return [...filtered].sort((a, b) =>
        (a.displayName || '').localeCompare(b.displayName || '', 'de', { sensitivity: 'base' }),
      )
    }
    return filtered
  }, [activePatients, sortMode, visiblePatientIds])

  const noteCountsByStatus = useMemo(() => {
    const list = activeNotes
    /** @type {Record<string, number>} */
    const c = { open: 0, done: 0, postponed: 0, cancelled: 0, awaiting: 0 }
    for (const n of list) {
      const s = sanitizeNoteStatus(n.status)
      if (c[s] !== undefined) c[s] += 1
    }
    return c
  }, [activeNotes])
  const modalPatient = patientMap.get(modalPatientId)

  const patientNoteStats = useMemo(() => {
    const stats = new Map()
    const pList = activePatients
    const nList = activeNotes
    pList.forEach((patient) => stats.set(patient.id, { openCount: 0, latestOpenAt: 0 }))
    nList.forEach((note) => {
      const current = stats.get(note.patientId)
      if (!current || !countsAsActiveNote(sanitizeNoteStatus(note.status))) return
      current.openCount += 1
      const ts = new Date(note.createdAt ?? 0).getTime()
      if (!Number.isNaN(ts)) current.latestOpenAt = Math.max(current.latestOpenAt, ts)
    })
    return stats
  }, [activePatients, activeNotes])

  const modalPatientsSorted = useMemo(() => {
    const list = activePatients
    return [...list].sort((a, b) => {
      const aStats = patientNoteStats.get(a.id) || { openCount: 0, latestOpenAt: 0 }
      const bStats = patientNoteStats.get(b.id) || { openCount: 0, latestOpenAt: 0 }
      const aHasOpen = aStats.openCount > 0
      const bHasOpen = bStats.openCount > 0
      if (aHasOpen !== bHasOpen) return aHasOpen ? -1 : 1
      if (aStats.latestOpenAt !== bStats.latestOpenAt) return bStats.latestOpenAt - aStats.latestOpenAt
      return (a.displayName || '').localeCompare(b.displayName || '', 'de', { sensitivity: 'base' })
    })
  }, [activePatients, patientNoteStats])

  const modalPatientNotes = useMemo(() => {
    if (!modalPatientId) return []
    const nList = activeNotes
    return nList
      .filter((note) => note.patientId === modalPatientId)
      .sort((a, b) => {
        const tb = new Date(b.createdAt ?? 0).getTime()
        const ta = new Date(a.createdAt ?? 0).getTime()
        const sb = Number.isNaN(tb) ? 0 : tb
        const sa = Number.isNaN(ta) ? 0 : ta
        return sb - sa
      })
  }, [activeNotes, modalPatientId])

  const modalPatientAuditSorted = useMemo(() => {
    if (!modalPatient?.auditLog?.length) return []
    return [...modalPatient.auditLog].sort(
      (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
    )
  }, [modalPatient])

  const patientNameByUserAndId = useMemo(() => {
    const map = new Map()
    for (const [uid, list] of Object.entries(patientsByUser || {})) {
      if (!Array.isArray(list)) continue
      const byPatient = new Map()
      for (const p of list) {
        if (!p?.id) continue
        byPatient.set(p.id, p.displayName || 'Unbenannt')
      }
      map.set(uid, byPatient)
    }
    return map
  }, [patientsByUser])

  const adminUserLogs = useMemo(() => {
    const now = Date.now()
    const ageLimit =
      logTimeFilter === 'today'
        ? now - 24 * 60 * 60 * 1000
        : logTimeFilter === '7d'
          ? now - 7 * 24 * 60 * 60 * 1000
          : 0
    const q = logSearch.trim().toLowerCase()
    return users.map((u) => {
      const base = Array.isArray(userActivityLogByUser[u.id]) ? userActivityLogByUser[u.id] : []
      const entries = base
        .filter((entry) => {
          if (logActionFilter !== 'all' && entry.action !== logActionFilter) return false
          const ts = new Date(entry.at).getTime()
          if (ageLimit > 0 && !Number.isNaN(ts) && ts < ageLimit) return false
          if (!q) return true
          const patientName =
            entry.patientName ||
            (entry.patientId ? patientNameByUserAndId.get(u.id)?.get(entry.patientId) || '' : '')
          const actionLabel = LOG_ACTION_LABELS[entry.action] || entry.action
          return [entry.username, actionLabel, patientName, entry.noteTitle, entry.noteType]
            .join(' ')
            .toLowerCase()
            .includes(q)
        })
        .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      return { user: u, entries }
    })
  }, [users, userActivityLogByUser, logActionFilter, logTimeFilter, logSearch, patientNameByUserAndId])

  keyboardNavRef.current = {
    sortedPatients,
    modalPatientsSorted,
    activePatientId,
    modalPatientId,
    notesModalOpen,
  }

  useEffect(() => {
    if (!currentUserId || isAdmin) return
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return
      const key = event.key
      if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'k') {
        event.preventDefault()
        const el = searchInputRef.current
        if (el) {
          el.focus()
          el.select?.()
        }
        return
      }
      if (event.altKey && (key === 'ArrowDown' || key === 'ArrowUp')) {
        const {
          sortedPatients: sp,
          modalPatientsSorted: mp,
          activePatientId: ap,
          modalPatientId: mid,
          notesModalOpen: modalOpen,
        } = keyboardNavRef.current
        const list = modalOpen ? mp : sp
        if (!list.length) return
        event.preventDefault()
        const curId = modalOpen ? mid : ap
        const idx = list.findIndex((p) => p.id === curId)
        const nextIdx =
          idx < 0
            ? key === 'ArrowDown'
              ? 0
              : list.length - 1
            : key === 'ArrowDown'
              ? (idx + 1) % list.length
              : (idx - 1 + list.length) % list.length
        const nextId = list[nextIdx].id
        if (modalOpen) {
          setModalPatientId(nextId)
        } else {
          setActivePatientId(nextId)
          setNoteForm((prev) => ({ ...prev, patientId: nextId }))
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [currentUserId, isAdmin])

  const handleLogin = async (event) => {
    event.preventDefault()
    const username = authForm.username.trim()
    const password = authForm.password
    if (!username || !password) return
    setAuthGateMessage('')

    if (CLOUD) {
      try {
        setCloudError(null)
        const supabase = getSupabase()
        const email = usernameToEmail(username)
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        setAuthForm({ username: '', password: '' })
      } catch (err) {
        const friendly = mapSupabaseAuthError(err)
        setCloudError(friendly)
        setAuthGateMessage(friendly)
        alert(friendly)
      }
      return
    }

    const user = users.find((u) => u.username.toLowerCase() === username.toLowerCase())
    if (!user) {
      if (import.meta.env.DEV) console.warn('[Pflege-Notizen] Login: unbekannter Name', username)
      const msg =
        'Benutzer existiert nicht (lokaler Modus). Auf einem anderen Gerät angelegte Online-Konten sind hier nicht sichtbar – gleiche Web-App mit Supabase nutzen.'
      setAuthGateMessage(msg)
      alert(msg)
      return
    }
    if (!isUserActive(user)) {
      const msg = 'Dieser Benutzer ist deaktiviert und kann sich nicht anmelden.'
      setAuthGateMessage(msg)
      alert(msg)
      return
    }

    const isDefaultAdmin =
      user.username.toLowerCase() === DEFAULT_ADMIN_USERNAME.toLowerCase() &&
      password === DEFAULT_ADMIN_PASSWORD

    let hashed = ''
    try {
      hashed = await sha256Hex(password)
    } catch (error) {
      if (import.meta.env.DEV) console.warn('[Pflege-Notizen] SHA-256 fehlgeschlagen:', error)
      if (isDefaultAdmin) {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === user.id ? { ...u, passwordHash: DEFAULT_ADMIN_PASSWORD_HASH, legacyPassword: '' } : u,
          ),
        )
        appendUserActivityEntry({ userId: user.id, username: user.username, action: LOG_ACTION.LOGIN })
        setCurrentUserId(user.id)
        setAuthForm({ username: '', password: '' })
        return
      }
      alert(
        'Anmeldung technisch nicht möglich (Verschlüsselung im Browser). Bitte die App über http://localhost starten, nicht als lokale Datei öffnen.',
      )
      return
    }

    const matchesHash = user.passwordHash && user.passwordHash === hashed
    const matchesLegacy = user.legacyPassword && user.legacyPassword === password

    if (matchesHash || matchesLegacy) {
      appendUserActivityEntry({ userId: user.id, username: user.username, action: LOG_ACTION.LOGIN })
      setCurrentUserId(user.id)
      setAuthForm({ username: '', password: '' })
      return
    }

    if (isDefaultAdmin) {
      if (import.meta.env.DEV) {
        console.info('[Pflege-Notizen] Standard-Admin: Hash repariert (Passwort stimmte, Speicher war inkonsistent).')
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, passwordHash: hashed, legacyPassword: '' } : u)),
      )
      appendUserActivityEntry({ userId: user.id, username: user.username, action: LOG_ACTION.LOGIN })
      setCurrentUserId(user.id)
      setAuthForm({ username: '', password: '' })
      return
    }

    if (import.meta.env.DEV) console.warn('[Pflege-Notizen] Login: Passwort falsch für', user.username)
    const msg = 'Falsches Passwort (lokaler Modus).'
    setAuthGateMessage(msg)
    alert(msg)
  }

  const clearInactivityTimers = useCallback(() => {
    if (inactivityWarningTimerRef.current !== null) {
      window.clearTimeout(inactivityWarningTimerRef.current)
      inactivityWarningTimerRef.current = null
    }
    if (inactivityLogoutTimerRef.current !== null) {
      window.clearTimeout(inactivityLogoutTimerRef.current)
      inactivityLogoutTimerRef.current = null
    }
    setInactivityWarningVisible(false)
  }, [])

  const clearSessionState = useCallback(() => {
    clearInactivityTimers()
    if (CLOUD) {
      void getSupabase().auth.signOut()
    }
    setCurrentUserId('')
    setPatients([])
    setNotes([])
    setSearch('')
    setActivePatientId('')
    setModalPatientId('')
    setPatientForm(getEmptyPatientForm())
    setNoteForm(getEmptyNoteForm())
    setNotesModalOpen(false)
    setExpandedUserId('')
    setAdminUserForm({ username: '', password: '', role: 'user' })
  }, [clearInactivityTimers])

  const scheduleInactivityTimers = useCallback(() => {
    clearInactivityTimers()
    inactivityWarningTimerRef.current = window.setTimeout(() => {
      setInactivityWarningVisible(true)
    }, INACTIVITY_WARNING_AT_MS)
    inactivityLogoutTimerRef.current = window.setTimeout(() => {
      setInactivityWarningVisible(false)
      clearSessionState()
    }, INACTIVITY_LOGOUT_MS)
  }, [clearInactivityTimers, clearSessionState])

  const bumpActivity = useCallback(() => {
    scheduleInactivityTimers()
  }, [scheduleInactivityTimers])

  useEffect(() => {
    if (!currentUserId) {
      clearInactivityTimers()
      return
    }
    scheduleInactivityTimers()
    const onActivity = () => bumpActivity()
    const opts = { capture: true, passive: true }
    window.addEventListener('mousedown', onActivity, opts)
    window.addEventListener('keydown', onActivity, opts)
    window.addEventListener('touchstart', onActivity, opts)
    window.addEventListener('scroll', onActivity, opts)
    window.addEventListener('click', onActivity, opts)
    return () => {
      window.removeEventListener('mousedown', onActivity, true)
      window.removeEventListener('keydown', onActivity, true)
      window.removeEventListener('touchstart', onActivity, true)
      window.removeEventListener('scroll', onActivity, true)
      window.removeEventListener('click', onActivity, true)
      clearInactivityTimers()
    }
  }, [currentUserId, bumpActivity, scheduleInactivityTimers, clearInactivityTimers])

  const handleLogout = () => {
    if (!currentUser || !currentUserId) {
      clearSessionState()
      return
    }
    const wantBackup = window.confirm(
      'Vor dem Abmelden: Möchten Sie eine Sicherungskopie (JSON) Ihrer Patienten und Notizen herunterladen?\n\nOK = Ja, Backup speichern\nAbbrechen = Nein, nur abmelden',
    )
    if (wantBackup) {
      const exportedAt = triggerJsonBackupDownload(currentUser.username, patients, notes)
      recordExportTimestamp(currentUserId, exportedAt)
    }
    appendUserActivityEntry({
      userId: currentUserId,
      username: currentUser.username,
      action: LOG_ACTION.LOGOUT,
    })
    clearSessionState()
  }

  const createUserByAdmin = async (event) => {
    event.preventDefault()
    if (!isAdmin) return
    const username = adminUserForm.username.trim()
    const password = adminUserForm.password.trim()
    if (!username || !password) return
    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      alert('Benutzername existiert bereits.')
      return
    }
    if (CLOUD) {
      try {
        setCloudError(null)
        await sbAdmin.adminCreateUser({
          username,
          password,
          role: adminUserForm.role === 'admin' ? 'admin' : 'user',
        })
        const list = await sbData.fetchProfiles()
        setUsers(list)
        setAdminUserForm({ username: '', password: '', role: 'user' })
      } catch (err) {
        setCloudError(err?.message || String(err))
        alert(err?.message || 'Benutzer konnte nicht angelegt werden.')
      }
      return
    }
    const id = createId()
    const passwordHash = await sha256Hex(password)
    setUsers((prev) => [
      ...prev,
      {
        id,
        username,
        role: adminUserForm.role === 'admin' ? 'admin' : 'user',
        isActive: true,
        passwordHash,
        legacyPassword: '',
      },
    ])
    setPatientsByUser((prev) => ({ ...prev, [id]: [] }))
    setNotesByUser((prev) => ({ ...prev, [id]: [] }))
    setAdminUserForm({ username: '', password: '', role: 'user' })
  }

  const setUserActiveStateByAdmin = (userId, nextActive) => {
    if (!isAdmin) return
    if (userId === currentUserId) {
      alert('Der aktuell eingeloggte Admin kann nicht deaktiviert werden.')
      return
    }
    const target = users.find((u) => u.id === userId)
    if (!target) return
    if (!nextActive && target.role === 'admin') {
      const otherActiveAdminExists = users.some(
        (u) => u.id !== userId && u.role === 'admin' && isUserActive(u),
      )
      if (!otherActiveAdminExists) {
        alert('Mindestens ein aktiver Admin muss bestehen bleiben.')
        return
      }
    }
    if (CLOUD) {
      void (async () => {
        try {
          setCloudError(null)
          await sbAdmin.adminUpdateUser({ userId, isActive: nextActive })
          const list = await sbData.fetchProfiles()
          setUsers(list)
        } catch (err) {
          setCloudError(err?.message || String(err))
          alert(err?.message || 'Status konnte nicht geändert werden.')
        }
      })()
      return
    }
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, isActive: !!nextActive } : u)))
  }

  const openUserEditor = (user) => {
    if (expandedUserId === user.id) {
      setExpandedUserId('')
      return
    }
    setExpandedUserId(user.id)
    setUserEditForm({
      username: user.username,
      role: user.role === 'admin' ? 'admin' : 'user',
      newPassword: '',
      confirmPassword: '',
    })
  }

  const cancelUserEdit = () => {
    setExpandedUserId('')
    setUserEditForm({
      username: '',
      role: 'user',
      newPassword: '',
      confirmPassword: '',
    })
  }

  const saveUserByAdmin = async (userId) => {
    if (!isAdmin) return
    const target = users.find((u) => u.id === userId)
    if (!target) return
    const username = userEditForm.username.trim()
    const role = userEditForm.role === 'admin' ? 'admin' : 'user'
    const newPassword = userEditForm.newPassword
    const confirmPassword = userEditForm.confirmPassword

    if (!username) {
      alert('Benutzername darf nicht leer sein.')
      return
    }

    const duplicate = users.some(
      (u) => u.id !== userId && u.username.toLowerCase() === username.toLowerCase(),
    )
    if (duplicate) {
      alert('Benutzername ist bereits vergeben.')
      return
    }

    if (newPassword || confirmPassword) {
      if (!newPassword || !confirmPassword) {
        alert('Bitte neues Passwort und Bestätigung vollständig ausfüllen.')
        return
      }
      if (newPassword !== confirmPassword) {
        alert('Neues Passwort und Bestätigung stimmen nicht überein.')
        return
      }
    }

    if (target.role === 'admin' && role !== 'admin') {
      const otherAdminExists = users.some(
        (u) => u.id !== userId && u.role === 'admin' && isUserActive(u),
      )
      if (!otherAdminExists) {
        alert('Mindestens ein aktiver Admin muss bestehen bleiben.')
        return
      }
    }

    if (CLOUD) {
      try {
        setCloudError(null)
        await sbAdmin.adminUpdateUser({
          userId,
          username,
          role,
          ...(newPassword ? { password: newPassword } : {}),
        })
        const list = await sbData.fetchProfiles()
        setUsers(list)
        cancelUserEdit()
      } catch (err) {
        setCloudError(err?.message || String(err))
        alert(err?.message || 'Speichern fehlgeschlagen.')
      }
      return
    }

    let nextPasswordHash = target.passwordHash
    let nextLegacyPassword = ''
    if (newPassword) {
      nextPasswordHash = await sha256Hex(newPassword)
    }

    setUsers((prev) =>
      prev.map((u) =>
        u.id === userId
          ? {
              ...u,
              username,
              role,
              isActive: isUserActive(u),
              passwordHash: nextPasswordHash,
              legacyPassword: nextLegacyPassword,
            }
          : u,
      ),
    )
    cancelUserEdit()
  }

  const addPatient = (event) => {
    event.preventDefault()
    if (!currentUserId || !currentUser || !patientForm.displayName.trim()) return
    const now = new Date().toISOString()
    const patientCreatedEntry = createAuditEntry({
      userId: currentUserId,
      username: currentUser.username,
      action: AUDIT_ACTION.PATIENT_CREATED,
    })
    const maxSort = patients.reduce(
      (m, p) => Math.max(m, typeof p.sortIndex === 'number' ? p.sortIndex : 0),
      0,
    )
    const next = {
      id: createId(),
      displayName: patientForm.displayName.trim(),
      tasks: patientForm.tasks
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      createdAt: now,
      auditLog: [patientCreatedEntry],
      sortIndex: maxSort + 1,
    }
    setPatients((current) => [...current, next])
    if (CLOUD && currentUserId) {
      void sbData.upsertPatient(next, currentUserId).catch((err) => {
        setCloudError(err?.message || String(err))
      })
    }
    appendUserActivityEntry({
      userId: currentUserId,
      username: currentUser.username,
      action: LOG_ACTION.PATIENT_CREATED,
      patientId: next.id,
      patientName: next.displayName,
    })
    setPatientForm(getEmptyPatientForm())
    setActivePatientId(next.id)
    setModalPatientId(next.id)
    setNoteForm((prev) => ({ ...prev, patientId: next.id }))
  }

  const removePatient = (patientId) => {
    const ok = window.confirm('Patient in den Papierkorb verschieben?')
    if (!ok) return
    const patient = patients.find((p) => p.id === patientId)
    const now = new Date().toISOString()
    setPatients((current) => current.map((p) => (p.id === patientId ? { ...p, deletedAt: now } : p)))
    setNotes((current) =>
      current.map((n) => (n.patientId === patientId ? { ...n, deletedAt: n.deletedAt || now } : n)),
    )
    if (activePatientId === patientId) {
      setActivePatientId('')
      setNoteForm((prev) => ({ ...prev, patientId: '' }))
    }
    if (modalPatientId === patientId) setModalPatientId('')
    if (currentUserId && currentUser) {
      appendUserActivityEntry({
        userId: currentUserId,
        username: currentUser.username,
        action: LOG_ACTION.PATIENT_DELETED,
        patientId,
        patientName: patient?.displayName || '',
      })
    }
    if (CLOUD && currentUserId) {
      const nextPatients = patients.map((p) => (p.id === patientId ? { ...p, deletedAt: now } : p))
      const nextNotes = notes.map((n) =>
        n.patientId === patientId ? { ...n, deletedAt: n.deletedAt || now } : n,
      )
      const pRow = nextPatients.find((p) => p.id === patientId)
      if (pRow) {
        void sbData.upsertPatient(pRow, currentUserId).catch((err) => setCloudError(err?.message || String(err)))
      }
      void Promise.all(
        nextNotes.filter((n) => n.patientId === patientId).map((n) => sbData.upsertNote(n, currentUserId)),
      ).catch((err) => setCloudError(err?.message || String(err)))
    }
  }

  const movePatient = (patientId, direction) => {
    setPatients((current) => {
      const index = current.findIndex((p) => p.id === patientId)
      if (index < 0) return current
      const nextIndex = direction === 'up' ? index - 1 : index + 1
      if (nextIndex < 0 || nextIndex >= current.length) return current
      const clone = [...current]
      ;[clone[index], clone[nextIndex]] = [clone[nextIndex], clone[index]]
      if (CLOUD && currentUserId) {
        queueMicrotask(() =>
          sbData.savePatientSortOrder(currentUserId, clone.map((p) => p.id)).catch((err) => {
            setCloudError(err?.message || String(err))
          }),
        )
      }
      return clone
    })
    const patient = patients.find((p) => p.id === patientId)
    if (currentUserId && currentUser && patient) {
      appendUserActivityEntry({
        userId: currentUserId,
        username: currentUser.username,
        action: LOG_ACTION.PATIENT_UPDATED,
        patientId,
        patientName: patient.displayName,
      })
    }
  }

  const addNote = (event) => {
    event.preventDefault()
    if (!currentUserId || !currentUser) return
    const patientId = noteForm.patientId
    if (!patientId || !noteForm.title.trim()) return
    const now = new Date().toISOString()
    const next = {
      id: createId(),
      patientId,
      type: noteForm.type,
      title: noteForm.title.trim(),
      bullets: noteForm.bullets
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
      status: NOTE_STATUS.OPEN,
      createdAt: now,
      updatedAt: now,
      createdByUserId: currentUserId,
      createdByUsername: currentUser.username,
      updatedByUserId: currentUserId,
      updatedByUsername: currentUser.username,
      dueDate: noteForm.dueDate,
    }
    appendPatientAuditEntry(patientId, {
      action: AUDIT_ACTION.NOTE_CREATED,
      noteId: next.id,
      noteTitle: next.title,
    })
    setNotes((current) => [next, ...current])
    if (CLOUD && currentUserId) {
      void sbData.upsertNote(next, currentUserId).catch((err) => setCloudError(err?.message || String(err)))
    }
    const patientName = patients.find((p) => p.id === patientId)?.displayName || ''
    appendUserActivityEntry({
      userId: currentUserId,
      username: currentUser.username,
      action: LOG_ACTION.NOTE_CREATED,
      patientId,
      patientName,
      noteId: next.id,
      noteTitle: next.title,
      noteType: next.type,
    })
    setModalPatientId(patientId)
    setNoteForm((prev) => ({ ...prev, patientId, type: prev.type || NOTE_TYPES[0], title: '', bullets: '', dueDate: '' }))
  }

  const setNoteStatus = (noteId, status) => {
    if (!currentUserId || !currentUser) return
    const nextSt = sanitizeNoteStatus(status)
    const target = notes.find((n) => n.id === noteId)
    if (!target) return
    const prevSt = sanitizeNoteStatus(target.status)
    if (prevSt === nextSt) return
    const now = new Date().toISOString()
    const updatedNote = {
      ...target,
      status: nextSt,
      updatedAt: now,
      updatedByUserId: currentUserId,
      updatedByUsername: currentUser.username,
    }
    setNotes((current) => current.map((n) => (n.id === noteId ? updatedNote : n)))
    if (CLOUD && currentUserId) {
      void sbData.upsertNote(updatedNote, currentUserId).catch((err) => setCloudError(err?.message || String(err)))
    }
    if (target.patientId) {
      appendPatientAuditEntry(target.patientId, {
        action: AUDIT_ACTION.NOTE_STATUS_CHANGED,
        noteId,
        noteTitle: target.title,
        meta: { fromStatus: prevSt, toStatus: nextSt },
      })
    }
    appendUserActivityEntry({
      userId: currentUserId,
      username: currentUser.username,
      action: nextSt === NOTE_STATUS.DONE ? LOG_ACTION.NOTE_DONE : LOG_ACTION.NOTE_UPDATED,
      patientId: target.patientId || '',
      patientName: patients.find((p) => p.id === target.patientId)?.displayName || '',
      noteId,
      noteTitle: target.title,
      noteType: target.type,
    })
  }

  const quickToggleNoteDone = (noteId) => {
    const target = notes.find((n) => n.id === noteId)
    if (!target) return
    const prevSt = sanitizeNoteStatus(target.status)
    setNoteStatus(noteId, prevSt === NOTE_STATUS.DONE ? NOTE_STATUS.OPEN : NOTE_STATUS.DONE)
  }

  const removeNote = (noteId) => {
    const ok = window.confirm('Notiz in den Papierkorb verschieben?')
    if (!ok) return
    const target = notes.find((n) => n.id === noteId)
    if (target?.patientId) {
      appendPatientAuditEntry(target.patientId, {
        action: AUDIT_ACTION.NOTE_DELETED,
        noteId,
        noteTitle: target.title,
      })
    }
    const now = new Date().toISOString()
    const softNote = target ? { ...target, deletedAt: now } : null
    setNotes((current) => current.map((n) => (n.id === noteId ? { ...n, deletedAt: now } : n)))
    if (CLOUD && currentUserId && softNote) {
      void sbData.upsertNote(softNote, currentUserId).catch((err) => setCloudError(err?.message || String(err)))
    }
    if (target && currentUserId && currentUser) {
      appendUserActivityEntry({
        userId: currentUserId,
        username: currentUser.username,
        action: LOG_ACTION.NOTE_DELETED,
        patientId: target.patientId || '',
        patientName: patients.find((p) => p.id === target.patientId)?.displayName || '',
        noteId: target.id,
        noteTitle: target.title,
        noteType: target.type,
      })
    }
  }

  const restorePatientFromTrash = (patientId) => {
    const patient = patients.find((p) => p.id === patientId)
    setPatients((current) => current.map((p) => (p.id === patientId ? { ...p, deletedAt: '' } : p)))
    const nextNotes = notes.map((n) =>
      n.patientId === patientId && n.deletedAt ? { ...n, deletedAt: '' } : n,
    )
    setNotes(nextNotes)
    if (CLOUD && currentUserId) {
      const pRow = patient ? { ...patient, deletedAt: '' } : null
      if (pRow) {
        void sbData.upsertPatient(pRow, currentUserId).catch((err) => setCloudError(err?.message || String(err)))
      }
      void Promise.all(
        nextNotes.filter((n) => n.patientId === patientId).map((n) => sbData.upsertNote(n, currentUserId)),
      ).catch((err) => setCloudError(err?.message || String(err)))
    }
    if (currentUserId && currentUser) {
      appendUserActivityEntry({
        userId: currentUserId,
        username: currentUser.username,
        action: LOG_ACTION.PATIENT_RESTORED,
        patientId,
        patientName: patient?.displayName || '',
      })
    }
  }

  const purgePatientPermanently = (patientId) => {
    const ok = window.confirm(
      'Patient endgültig löschen? Diese Aktion entfernt den Patienten und alle zugehörigen Notizen unwiderruflich.',
    )
    if (!ok) return
    setPatients((current) => current.filter((p) => p.id !== patientId))
    setNotes((current) => current.filter((n) => n.patientId !== patientId))
    if (CLOUD && currentUserId) {
      void sbData.deletePatientCascade(patientId).catch((err) => setCloudError(err?.message || String(err)))
    }
  }

  const restoreNoteFromTrash = (noteId) => {
    const note = notes.find((n) => n.id === noteId)
    if (!note) return
    if (note.patientId && !activePatients.some((p) => p.id === note.patientId)) {
      alert('Notiz kann nicht wiederhergestellt werden, solange der zugehörige Patient im Papierkorb ist.')
      return
    }
    const restored = { ...note, deletedAt: '' }
    setNotes((current) => current.map((n) => (n.id === noteId ? restored : n)))
    if (CLOUD && currentUserId) {
      void sbData.upsertNote(restored, currentUserId).catch((err) => setCloudError(err?.message || String(err)))
    }
    if (currentUserId && currentUser) {
      appendUserActivityEntry({
        userId: currentUserId,
        username: currentUser.username,
        action: LOG_ACTION.NOTE_RESTORED,
        patientId: note.patientId || '',
        patientName: patients.find((p) => p.id === note.patientId)?.displayName || '',
        noteId: note.id,
        noteTitle: note.title,
        noteType: note.type,
      })
    }
  }

  const purgeNotePermanently = (noteId) => {
    const ok = window.confirm('Notiz endgültig löschen? Diese Aktion ist unwiderruflich.')
    if (!ok) return
    setNotes((current) => current.filter((n) => n.id !== noteId))
    if (CLOUD && currentUserId) {
      void sbData.deleteNoteHard(noteId).catch((err) => setCloudError(err?.message || String(err)))
    }
  }

  const exportJson = () => {
    if (!currentUser || !currentUserId) return
    const exportedAt = triggerJsonBackupDownload(currentUser.username, patients, notes)
    recordExportTimestamp(currentUserId, exportedAt)
  }

  const importJson = async (event) => {
    if (!currentUserId) return
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      if (!Array.isArray(parsed.patients) || !Array.isArray(parsed.notes)) {
        throw new Error('Datei passt nicht zum erwarteten Format.')
      }
      const normP = parsed.patients.map(normalizePatient).filter(Boolean)
      const normN = parsed.notes.map(normalizeNote).filter(Boolean)
      setPatients(normP)
      setNotes(normN)
      if (CLOUD && currentUserId) {
        await sbData.bulkUpsertPatientsAndNotes(normP, normN, currentUserId)
      }
      setActivePatientId('')
      setModalPatientId('')
      setNoteForm(getEmptyNoteForm())
    } catch {
      alert('Import fehlgeschlagen. Bitte eine gültige JSON-Datei wählen.')
    } finally {
      event.target.value = ''
    }
  }

  const openNotesModal = () => {
    if (!modalPatientId && activePatients.length > 0) setModalPatientId(activePatients[0].id)
    setNotesModalOpen(true)
  }

  const migrateLocalSingleUserBucket = async () => {
    if (!CLOUD || !currentUserId || isAdmin) return
    const ok = window.confirm(
      'Lokale Daten (ein gespeichertes Konto) in Ihr Online-Konto übernehmen? Bereits vorhandene Online-Daten bleiben und werden mit den lokalen Einträgen ergänzt bzw. überschrieben (gleiche IDs).',
    )
    if (!ok) return
    try {
      setCloudError(null)
      const local = loadAppData()
      if (!local.users.length) {
        alert('Keine lokalen Daten gefunden.')
        return
      }
      if (local.users.length > 1) {
        alert(
          'Mehrere lokale Benutzerkonten gefunden. Bitte nutzen Sie JSON-Export/Import oder entfernen Sie alte Konten lokal.',
        )
        return
      }
      const oldId = local.users[0].id
      const p = (local.patientsByUser[oldId] || []).map(normalizePatient).filter(Boolean)
      const n = (local.notesByUser[oldId] || []).map(normalizeNote).filter(Boolean)
      await sbData.bulkUpsertPatientsAndNotes(p, n, currentUserId)
      const [freshP, freshN] = await Promise.all([
        sbData.fetchPatientsForUser(currentUserId),
        sbData.fetchNotesForUser(currentUserId),
      ])
      setPatients(freshP)
      setNotes(freshN)
      alert('Lokale Daten wurden übernommen.')
    } catch (err) {
      setCloudError(err?.message || String(err))
      alert(err?.message || 'Migration fehlgeschlagen.')
    }
  }

  if (!currentUser) {
    return (
      <main className="app">
        <DataModeBanner cloud={CLOUD} host={SUPABASE_PROJECT_HOST} />
        {CLOUD && !authReady && (
          <section className="card auth-card">
            <h1>Pflege-Notizen</h1>
            <p>Verbindung wird hergestellt …</p>
          </section>
        )}
        {(!CLOUD || authReady) && (
          <section className="card auth-card">
            <h1>Pflege-Notizen</h1>
            <p>
              {CLOUD
                ? 'Online-Anmeldung über Supabase. Passwörter werden sicher serverseitig geprüft (kein Klartext in der Datenbank).'
                : 'Lokale Anmeldung. Alle Daten bleiben nur auf diesem Gerät im Browser gespeichert.'}
            </p>
            {CLOUD && (
              <p className="auth-cloud-hint">
                Aus Ihrem Anmeldenamen wird intern eine E-Mail gebildet (z. B.{' '}
                <strong>{usernameToEmail(authForm.username.trim() || 'max')}</strong>) – Sie geben trotzdem nur
                Anmeldename und Passwort ein.
              </p>
            )}
            {(CLOUD && cloudError) || authGateMessage ? (
              <div className="backup-hint backup-hint--warn" role="alert">
                {authGateMessage || cloudError}
              </div>
            ) : null}
            {CLOUD && !online && (
              <div className="backup-hint backup-hint--warn" role="status">
                Keine Netzwerkverbindung. Anmeldung ist offline nicht möglich.
              </div>
            )}
            <form onSubmit={handleLogin} className="stack">
              <input
                value={authForm.username}
                onChange={(event) => {
                  setAuthGateMessage('')
                  setCloudError(null)
                  setAuthForm((prev) => ({ ...prev, username: event.target.value }))
                }}
                placeholder="Anmeldename"
                autoComplete="username"
              />
              <input
                type="password"
                value={authForm.password}
                onChange={(event) => setAuthForm((prev) => ({ ...prev, password: event.target.value }))}
                placeholder="Passwort"
                autoComplete="current-password"
              />
              <button type="submit">Anmelden</button>
            </form>
          </section>
        )}
      </main>
    )
  }

  return (
    <main className={discreteMode ? 'app discrete' : 'app'}>
      <DataModeBanner cloud={CLOUD} host={SUPABASE_PROJECT_HOST} />
      {CLOUD && cloudError && (
        <div className="backup-hint backup-hint--warn" role="alert">
          <strong>Online-Daten:</strong> {cloudError}
        </div>
      )}
      {CLOUD && !online && (
        <div className="backup-hint backup-hint--warn" role="status">
          Offline – Änderungen sind ggf. nicht möglich, bis die Verbindung wieder steht.
        </div>
      )}
      {CLOUD && currentUser && !isAdmin && (
        <div className="backup-hint backup-hint--info" role="region" aria-label="Migration">
          <span>Früher nur lokal gespeichert? </span>
          <button type="button" className="btn-import" onClick={() => void migrateLocalSingleUserBucket()}>
            Lokale Daten übernehmen (ein Konto)
          </button>
        </div>
      )}
      {inactivityWarningVisible && (
        <div className="inactivity-warning-overlay" role="alert" aria-live="polite">
          <div className="inactivity-warning-card card">
            <p>
              <strong>Inaktivität:</strong> Aus Sicherheitsgründen erfolgt in etwa <strong>1 Minute</strong> die
              automatische Abmeldung, wenn keine Aktivität mehr erkannt wird.
            </p>
            <button type="button" className="btn-primary" onClick={bumpActivity}>
              Angemeldet bleiben
            </button>
          </div>
        </div>
      )}
      <header className="topbar">
        <div>
          <h1>{isAdmin ? 'Admin-Verwaltung' : 'Pflege-Notizen'}</h1>
          <p>
            {isAdmin
              ? CLOUD
                ? 'Benutzerverwaltung und Rollen in der Online-Datenbank (Supabase).'
                : 'Benutzerverwaltung und Rollen lokal im Browser. Keine Cloud, keine Server-Kommunikation.'
              : CLOUD
                ? 'Patienten und Notizen werden online gespeichert und zwischen Ihren Geräten synchronisiert.'
                : 'Lokal im Browser. Keine Cloud, keine Server-Kommunikation.'}
          </p>
          <small className="current-user">Angemeldet als: {currentUser.username}</small>
          <small className="current-user">Rolle: {isAdmin ? 'Admin' : 'Benutzer'}</small>
          {!isAdmin && (
            <small className="backup-meta">
              Letztes Backup (Export):{' '}
              {lastExportAtState ? formatDateTime(lastExportAtState) : 'Noch kein Export erfasst'}
            </small>
          )}
        </div>
        <div className="topbar-actions">
          {isAdmin && (
            <button type="button" className="btn-export" onClick={() => setAdminLogOpen(true)}>
              Log
            </button>
          )}
          {!isAdmin && (
            <>
              <button type="button" className="btn-discrete" onClick={() => setDiscreteMode((v) => !v)}>
                {discreteMode ? 'Diskret-Modus aus' : 'Diskret-Modus an'}
              </button>
              <button type="button" className="btn-export" onClick={exportJson}>
                JSON Export
              </button>
              <button type="button" className="btn-primary" onClick={openNotesModal}>
                Notizen
              </button>
              <button type="button" className="btn-import" onClick={() => fileInputRef.current?.click()}>
                JSON Import
              </button>
            </>
          )}
          <button type="button" className="btn-danger" onClick={handleLogout}>
            Logout
          </button>
          {!isAdmin && <input ref={fileInputRef} type="file" accept=".json" onChange={importJson} hidden />}
        </div>
      </header>

      {!isAdmin && backupReminder && (
        <div
          className={backupReminder === 'never' ? 'backup-hint backup-hint--info' : 'backup-hint backup-hint--warn'}
          role="status"
        >
          {backupReminder === 'never'
            ? 'Hinweis: Es wurde noch kein JSON-Export ausgeführt. Bitte regelmäßig ein Backup über „JSON Export“ oder beim Abmelden sichern.'
            : `Hinweis: Seit über ${BACKUP_REMINDER_DAYS} Tagen wurde kein Export mehr ausgeführt. Bitte zeitnah ein Backup erstellen.`}
        </div>
      )}

      {isAdmin && (
        <section className="admin-dashboard">
          <article className="card panel admin-panel">
            <h2>Admin-Verwaltung</h2>
            <p className="admin-dashboard-intro">
              Hier verwalten Sie Benutzerkonten, Rollen und Zugangsdaten. Pflege- und Notizdaten sind in dieser Ansicht
              ausgeblendet.
            </p>
            <div className="admin-stats-grid">
              <div className="admin-stat-card">
                <strong>{users.length}</strong>
                <span>Benutzer gesamt</span>
              </div>
              <div className="admin-stat-card">
                <strong>{users.filter((u) => u.role === 'admin').length}</strong>
                <span>Admins</span>
              </div>
              <div className="admin-stat-card">
                <strong>{users.filter((u) => u.role !== 'admin').length}</strong>
                <span>Benutzer</span>
              </div>
            </div>
          <form onSubmit={createUserByAdmin} className="stack">
            <div className="inline">
              <input
                value={adminUserForm.username}
                onChange={(event) =>
                  setAdminUserForm((prev) => ({ ...prev, username: event.target.value }))
                }
                placeholder="Neuer Anmeldename"
              />
              <input
                type="password"
                value={adminUserForm.password}
                onChange={(event) =>
                  setAdminUserForm((prev) => ({ ...prev, password: event.target.value }))
                }
                placeholder="Start-Passwort"
              />
              <select
                value={adminUserForm.role}
                onChange={(event) => setAdminUserForm((prev) => ({ ...prev, role: event.target.value }))}
              >
                <option value="user">Benutzer</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <button type="submit">Benutzer anlegen</button>
          </form>
          <ul className="list cards-list">
            {users.map((user) => (
              <li key={user.id} className="admin-user-item">
                <div className="row admin-user-header">
                  <button
                    type="button"
                    className="toggle-user-btn"
                    onClick={() => openUserEditor(user)}
                    title="Benutzer bearbeiten"
                  >
                    {expandedUserId === user.id ? '▾' : '▸'}
                  </button>
                  <div className="admin-user-meta">
                    <strong>{user.username}</strong>
                    <div className="current-user">Rolle: {user.role === 'admin' ? 'Admin' : 'Benutzer'}</div>
                    {!isUserActive(user) && <div className="user-state-badge">Deaktiviert</div>}
                  </div>
                </div>
                <div className="inline-actions">
                  {expandedUserId === user.id && (
                    <button type="button" onClick={cancelUserEdit}>
                      Abbrechen
                    </button>
                  )}
                  {isUserActive(user) ? (
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => setUserActiveStateByAdmin(user.id, false)}
                    >
                      Deaktivieren
                    </button>
                  ) : (
                    <button type="button" className="btn-success" onClick={() => setUserActiveStateByAdmin(user.id, true)}>
                      Aktivieren
                    </button>
                  )}
                </div>
                {expandedUserId === user.id && (
                  <div className="admin-user-editor">
                    <div className="stack">
                      <input
                        value={userEditForm.username}
                        onChange={(event) =>
                          setUserEditForm((prev) => ({ ...prev, username: event.target.value }))
                        }
                        placeholder="Anmeldename"
                      />
                      <select
                        value={userEditForm.role}
                        onChange={(event) =>
                          setUserEditForm((prev) => ({ ...prev, role: event.target.value }))
                        }
                      >
                        <option value="admin">Admin</option>
                        <option value="user">Benutzer</option>
                      </select>
                      <input
                        type="password"
                        value={userEditForm.newPassword}
                        onChange={(event) =>
                          setUserEditForm((prev) => ({ ...prev, newPassword: event.target.value }))
                        }
                        placeholder="Neues Passwort (optional)"
                      />
                      <input
                        type="password"
                        value={userEditForm.confirmPassword}
                        onChange={(event) =>
                          setUserEditForm((prev) => ({ ...prev, confirmPassword: event.target.value }))
                        }
                        placeholder="Passwort bestätigen"
                      />
                      <div className="inline-actions">
                        <button type="button" className="btn-primary" onClick={() => saveUserByAdmin(user.id)}>
                          Änderungen speichern
                        </button>
                        <button type="button" onClick={cancelUserEdit}>
                          Abbrechen
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          </article>
        </section>
      )}

      {!isAdmin && (
        <>
      <section className="controls card">
        <input
          ref={searchInputRef}
          type="search"
          placeholder="Suche (Patient, Notiz-Art, Stichpunkt, Datum, Aufgaben...)"
          title="Tastenkürzel: Strg+K oder Cmd+K zum Fokussieren"
          aria-describedby="controls-shortcuts-hint"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <p className="controls-shortcuts-hint" id="controls-shortcuts-hint">
          <kbd>Strg</kbd>+<kbd>K</kbd> Suche · <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> Patient wechseln
          {notesModalOpen ? ' (im Notizen-Fenster)' : ''}
        </p>
        <select value={sortMode} onChange={(event) => setSortMode(event.target.value)}>
          {Object.entries(SORT_OPTIONS).map(([value, label]) => (
            <option key={value} value={value}>
              Sortierung: {label}
            </option>
          ))}
        </select>
        <select value={activePatientId} onChange={(event) => setActivePatientId(event.target.value)}>
          <option value="">Alle Patienten</option>
          {activePatients.map((patient) => (
            <option key={patient.id} value={patient.id}>
              {patient.displayName || 'Unbenannt'}
            </option>
          ))}
        </select>
      </section>

      <section className="grid">
        <article className="card panel patients-panel">
          <h2>Patienten</h2>
          <form onSubmit={addPatient} className="stack">
            <input
              value={patientForm.displayName}
              onChange={(event) => setPatientForm((prev) => ({ ...prev, displayName: event.target.value }))}
              placeholder="Anzeigename des Patienten"
            />
            <input
              value={patientForm.tasks}
              onChange={(event) => setPatientForm((prev) => ({ ...prev, tasks: event.target.value }))}
              placeholder="Aufgaben (regelmaessige To-dos, mit Komma trennen)"
            />
            <button type="submit">Patient hinzufügen</button>
          </form>
          <ul className="list cards-list">
            {sortedPatients.map((patient) => (
              <li
                key={patient.id}
                className={activePatientId === patient.id ? 'patient-card patient-card--active' : 'patient-card'}
              >
                <div className="row">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setActivePatientId(patient.id)
                      setNoteForm((prev) => ({ ...prev, patientId: patient.id }))
                    }}
                  >
                    <strong>{patient.displayName || 'Unbenannt'}</strong>
                  </button>
                  <div className="inline-actions">
                    <button type="button" onClick={() => movePatient(patient.id, 'up')}>
                      ↑
                    </button>
                    <button type="button" onClick={() => movePatient(patient.id, 'down')}>
                      ↓
                    </button>
                    <button type="button" onClick={() => removePatient(patient.id)}>
                      Löschen
                    </button>
                  </div>
                </div>
                {(Array.isArray(patient.tasks) ? patient.tasks : []).length > 0 && (
                  <p className="tags">
                    {(Array.isArray(patient.tasks) ? patient.tasks : []).map((task, taskIdx) => (
                      <span key={`${patient.id}-task-${taskIdx}`}>{task}</span>
                    ))}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </article>

        <article className="card panel notes-panel">
          <h2>Notiz anlegen</h2>
          <form onSubmit={addNote} className="stack note-form">
            <select
              value={noteForm.patientId}
              onChange={(event) => setNoteForm((prev) => ({ ...prev, patientId: event.target.value }))}
            >
              <option value="">Patient auswählen</option>
              {activePatients.map((patient) => (
                <option key={patient.id} value={patient.id}>
                  {patient.displayName || 'Unbenannt'}
                </option>
              ))}
            </select>
            <select
              className="note-type-select"
              value={noteForm.type}
              onChange={(event) => setNoteForm((prev) => ({ ...prev, type: event.target.value }))}
            >
              {NOTE_TYPES.map((type) => (
                <option key={type} value={type}>
                  Art: {type}
                </option>
              ))}
            </select>
            <div className="inline">
              <input
                value={noteForm.title}
                onChange={(event) => setNoteForm((prev) => ({ ...prev, title: event.target.value }))}
                placeholder="Kurzer Titel / wichtiger Hinweis"
              />
              <input
                type="date"
                value={noteForm.dueDate}
                onChange={(event) => setNoteForm((prev) => ({ ...prev, dueDate: event.target.value }))}
                title="Geplantes Datum / Fälligkeitsdatum"
              />
            </div>
            <textarea
              rows={4}
              value={noteForm.bullets}
              onChange={(event) => setNoteForm((prev) => ({ ...prev, bullets: event.target.value }))}
              placeholder="Aufgaben oder Stichpunkte (jede Zeile ein Punkt)"
            />
            <button type="submit">Notiz speichern</button>
          </form>
          <div className="note-summary">
            <div className="note-summary-grid" role="status" aria-label="Notizen nach Status">
              {NOTE_STATUS_OPTIONS.map((st) => (
                <span key={st} className={`note-summary-pill note-summary-pill--${st}`}>
                  {NOTE_STATUS_LABELS[st]}: {noteCountsByStatus[st] ?? 0}
                </span>
              ))}
            </div>
            <button type="button" className="btn-primary" onClick={openNotesModal}>
              Notizen anzeigen
            </button>
          </div>
        </article>
      </section>

      <section className="card panel trash-panel">
        <h2>Papierkorb</h2>
        <p className="trash-intro">
          Gelöschte Patienten und Notizen bleiben hier bis zur endgültigen Löschung erhalten.
        </p>
        <div className="trash-grid">
          <article>
            <h3>Patienten ({trashedPatients.length})</h3>
            <ul className="list cards-list">
              {trashedPatients.map((patient) => (
                <li key={patient.id}>
                  <div className="row">
                    <strong>{patient.displayName || 'Unbenannt'}</strong>
                    <div className="inline-actions">
                      <button type="button" className="btn-success" onClick={() => restorePatientFromTrash(patient.id)}>
                        Wiederherstellen
                      </button>
                      <button type="button" className="btn-danger" onClick={() => purgePatientPermanently(patient.id)}>
                        Endgültig löschen
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {trashedPatients.length === 0 && <p className="empty-state">Keine Patienten im Papierkorb.</p>}
          </article>
          <article>
            <h3>Notizen ({trashedNotes.length})</h3>
            <ul className="list cards-list">
              {trashedNotes.map((note) => (
                <li key={note.id}>
                  <div className="row">
                    <strong>{note.title || 'Ohne Titel'}</strong>
                    <div className="inline-actions">
                      <button type="button" className="btn-success" onClick={() => restoreNoteFromTrash(note.id)}>
                        Wiederherstellen
                      </button>
                      <button type="button" className="btn-danger" onClick={() => purgeNotePermanently(note.id)}>
                        Endgültig löschen
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {trashedNotes.length === 0 && <p className="empty-state">Keine Notizen im Papierkorb.</p>}
          </article>
        </div>
      </section>

      {notesModalOpen && (
        <section className="notes-modal-backdrop" role="dialog" aria-modal="true">
          <div className="notes-modal card">
            <header className="notes-modal-header">
              <div>
                <h2>Notizen</h2>
                <p>
                  Patient auswaehlen und alle Notizen chronologisch ansehen.{' '}
                  <span className="modal-shortcut-hint">
                    <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> Patient
                  </span>
                </p>
              </div>
              <button type="button" onClick={() => setNotesModalOpen(false)}>
                Schliessen
              </button>
            </header>

            <div className="notes-modal-body">
              <aside className="modal-patient-list">
                <h3>Patienten</h3>
                <ul className="list cards-list">
                  {modalPatientsSorted.map((patient) => (
                    <li
                      key={patient.id}
                      className={modalPatientId === patient.id ? 'modal-patient-item active-patient' : 'modal-patient-item'}
                    >
                      <button type="button" className="text-button" onClick={() => setModalPatientId(patient.id)}>
                        <strong>{patient.displayName || 'Unbenannt'}</strong>
                        {(patientNoteStats.get(patient.id)?.openCount || 0) > 0 && (
                          <span className="patient-open-badge">
                            Aktiv: {patientNoteStats.get(patient.id)?.openCount}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>

              <article className="modal-notes-panel">
                {modalPatient ? (
                  <>
                    <div className="modal-notes-head">
                      <h3>{modalPatient.displayName}</h3>
                    </div>
                    <ul className="list cards-list">
                      {modalPatientNotes.map((note) => {
                        const st = sanitizeNoteStatus(note.status)
                        const terminal = isTerminalNoteStatus(st)
                        const urgency = terminal ? 'none' : getDueUrgency(note.dueDate)
                        const dueClass =
                          urgency === 'overdue' ? 'note-due-overdue' : urgency === 'today' ? 'note-due-today' : ''
                        return (
                          <li key={note.id} className={`note-card note-st-${st} ${dueClass}`.trim()}>
                            <div className="row note-top">
                              <span className="chip">{note.type}</span>
                              <span className={`note-status-chip note-status-chip--${st}`}>
                                {NOTE_STATUS_LABELS[st]}
                              </span>
                            </div>
                            {st === NOTE_STATUS.OPEN && <span className="new-badge">Neu</span>}
                            {urgency === 'overdue' && (
                              <span className="due-badge due-badge--overdue" role="status">
                                Überfällig
                              </span>
                            )}
                            {urgency === 'today' && (
                              <span className="due-badge due-badge--today" role="status">
                                Heute fällig
                              </span>
                            )}
                            <strong className="note-title">{note.title}</strong>
                            <div className="note-meta">
                              <span>Geplant: {formatDate(note.dueDate)}</span>
                            </div>
                            <div className="note-actors">
                              <span>
                                Erstellt: {formatDateTime(note.createdAt)}
                                {note.createdByUsername ? ` · ${note.createdByUsername}` : ''}
                              </span>
                              {noteHasMeaningfulUpdate(note) ? (
                                <span>
                                  Geändert: {formatDateTime(note.updatedAt)}
                                  {note.updatedByUsername ? ` · ${note.updatedByUsername}` : ''}
                                </span>
                              ) : null}
                            </div>
                            {note.bullets?.length > 0 && (
                              <ul className="bullets">
                                {note.bullets.map((bullet, index) => (
                                  <li key={`${note.id}-${index}`}>{bullet}</li>
                                ))}
                              </ul>
                            )}
                            <div className="inline-actions actions-row note-card-actions">
                              <label className="note-status-label">
                                <span className="sr-only">Status</span>
                                <select
                                  className="note-status-select"
                                  value={st}
                                  onChange={(event) => setNoteStatus(note.id, event.target.value)}
                                >
                                  {NOTE_STATUS_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {NOTE_STATUS_LABELS[opt]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <button
                                type="button"
                                className={st === NOTE_STATUS.DONE ? '' : 'btn-success'}
                                onClick={() => quickToggleNoteDone(note.id)}
                              >
                                {st === NOTE_STATUS.DONE ? 'Wieder offen' : 'Erledigt'}
                              </button>
                              <button type="button" className="btn-danger" onClick={() => removeNote(note.id)}>
                                Loeschen
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                    {modalPatientNotes.length === 0 && (
                      <p className="empty-state">Für diesen Patienten sind noch keine Notizen vorhanden.</p>
                    )}

                    <section className="patient-audit-panel" aria-labelledby="patient-audit-heading">
                      <h4 id="patient-audit-heading" className="patient-audit-heading">
                        Protokoll / Änderungsverlauf
                      </h4>
                      <p className="patient-audit-intro">
                        Zeitpunkt, Benutzer und Aktion je Patient. Ältere Daten ohne Protokoll erscheinen erst
                        nach neuen Änderungen.
                      </p>
                      {modalPatientAuditSorted.length === 0 ? (
                        <p className="empty-state patient-audit-empty">Noch keine Einträge im Protokoll.</p>
                      ) : (
                        <ol className="patient-audit-list">
                          {modalPatientAuditSorted.map((entry) => (
                            <li key={entry.id} className="patient-audit-item">
                              <div className="patient-audit-row">
                                <time className="patient-audit-time" dateTime={entry.at}>
                                  {formatDateTime(entry.at)}
                                </time>
                                <span className="patient-audit-user">{entry.username || '—'}</span>
                              </div>
                              <div className="patient-audit-detail">
                                <span className="patient-audit-action">
                                  {describeAuditAction(entry.action, entry.meta)}
                                </span>
                                {entry.noteTitle ? (
                                  <span className="patient-audit-note-title">„{entry.noteTitle}“</span>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>
                  </>
                ) : (
                  <p className="empty-state">Bitte links einen Patienten auswählen.</p>
                )}
              </article>
            </div>
          </div>
        </section>
      )}
        </>
      )}

      {isAdmin && adminLogOpen && (
        <section className="notes-modal-backdrop" role="dialog" aria-modal="true">
          <div className="notes-modal card admin-log-modal">
            <header className="notes-modal-header">
              <div>
                <h2>Log</h2>
                <p>Benutzerbezogener Aktivitätsverlauf (neueste Einträge oben).</p>
              </div>
              <button type="button" onClick={() => setAdminLogOpen(false)}>
                Schliessen
              </button>
            </header>
            <div className="admin-log-filters">
              <input
                type="search"
                placeholder="Suche im Log (Benutzer, Aktion, Patient, Notiz...)"
                value={logSearch}
                onChange={(event) => setLogSearch(event.target.value)}
              />
              <select value={logActionFilter} onChange={(event) => setLogActionFilter(event.target.value)}>
                <option value="all">Alle Aktionen</option>
                {Object.values(LOG_ACTION).map((action) => (
                  <option key={action} value={action}>
                    {LOG_ACTION_LABELS[action] || action}
                  </option>
                ))}
              </select>
              <select value={logTimeFilter} onChange={(event) => setLogTimeFilter(event.target.value)}>
                <option value="all">Alle Zeiträume</option>
                <option value="today">Heute</option>
                <option value="7d">Letzte 7 Tage</option>
              </select>
            </div>
            <div className="admin-log-list">
              {adminUserLogs.map(({ user, entries }) => (
                <article key={user.id} className="admin-log-user-card">
                  <div className="row admin-log-user-head">
                    <button
                      type="button"
                      className="toggle-user-btn"
                      onClick={() => setExpandedLogUserId((prev) => (prev === user.id ? '' : user.id))}
                      title="Log aufklappen"
                    >
                      {expandedLogUserId === user.id ? '▾' : '▸'}
                    </button>
                    <div className="admin-user-meta">
                      <strong>{user.username}</strong>
                      <small className="current-user">Einträge: {entries.length}</small>
                    </div>
                  </div>
                  {expandedLogUserId === user.id && (
                    <ul className="list cards-list">
                      {entries.map((entry) => {
                        const actionLabel = LOG_ACTION_LABELS[entry.action] || entry.action
                        const patientName =
                          entry.patientName ||
                          (entry.patientId ? patientNameByUserAndId.get(user.id)?.get(entry.patientId) || '' : '')
                        return (
                          <li key={entry.id} className="admin-log-entry-card">
                            <div className="row">
                              <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
                              <span className="admin-log-action-badge">{actionLabel}</span>
                            </div>
                            <div className="admin-log-entry-meta">
                              <span>Benutzer: {entry.username || user.username}</span>
                              {patientName && <span>Patient: {patientName}</span>}
                              {entry.noteTitle && <span>Notiz: {entry.noteTitle}</span>}
                              {entry.noteType && <span>Art: {entry.noteType}</span>}
                            </div>
                          </li>
                        )
                      })}
                      {entries.length === 0 && <li className="empty-state">Keine Log-Einträge für diesen Benutzer.</li>}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </div>
        </section>
      )}
    </main>
  )
}

export default App

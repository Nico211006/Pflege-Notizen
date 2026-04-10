import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { isBrokenRequiredSupabaseConfig, isIncompleteSupabaseEnv } from './config/appMode.js'
import './index.css'
import App from './App.jsx'

registerSW({ immediate: true })

const rootEl = document.getElementById('root')

const configErrorStyle = {
  fontFamily: 'system-ui, sans-serif',
  maxWidth: 560,
  margin: '10vh auto',
  padding: '1.5rem',
  lineHeight: 1.5,
}

if (isIncompleteSupabaseEnv()) {
  createRoot(rootEl).render(
    <div style={configErrorStyle}>
      <h1 style={{ color: '#163a66' }}>Pflege-Notizen</h1>
      <p>
        Die Supabase-Konfiguration ist <strong>unvollständig</strong>: <code>VITE_SUPABASE_URL</code> und{' '}
        <code>VITE_SUPABASE_ANON_KEY</code> müssen <strong>beide</strong> gesetzt sein, damit die App im Cloud-Modus
        läuft.
      </p>
      <p>
        Wenn Sie absichtlich nur lokal ohne Online arbeiten möchten, lassen Sie <strong>beide</strong> Werte leer (und
        setzen Sie nicht <code>VITE_REQUIRE_SUPABASE=true</code>).
      </p>
      <p>Die App startet nicht mit halber Konfiguration – das vermeidet einen stillen Wechsel in den Lokalmodus.</p>
    </div>,
  )
} else if (isBrokenRequiredSupabaseConfig()) {
  createRoot(rootEl).render(
    <div style={configErrorStyle}>
      <h1 style={{ color: '#163a66' }}>Pflege-Notizen</h1>
      <p>
        Dieses Deployment ist für den <strong>Online-Betrieb</strong> vorgesehen (<code>VITE_REQUIRE_SUPABASE</code>),
        aber <code>VITE_SUPABASE_URL</code> oder <code>VITE_SUPABASE_ANON_KEY</code> fehlt im Build.
      </p>
      <p>Bitte Umgebungsvariablen setzen und neu deployen – die App startet nicht im stillen Lokalmodus.</p>
    </div>,
  )
} else {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

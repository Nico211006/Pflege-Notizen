-- Pflege-Notizen: Supabase Schema, RLS, Realtime
-- Nach Projekt-Anlage in Supabase SQL Editor ausführen oder: supabase db push

-- ---------------------------------------------------------------------------
-- profiles (1:1 zu auth.users)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);

-- ---------------------------------------------------------------------------
-- patients / notes (owner = user_id = auth.uid())
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patients (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  audit_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sort_index INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_patients_user ON public.patients (user_id);
CREATE INDEX IF NOT EXISTS idx_patients_user_sort ON public.patients (user_id, sort_index);

CREATE TABLE IF NOT EXISTS public.notes (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES public.patients (id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  bullets JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by_user_id UUID,
  created_by_username TEXT,
  updated_by_user_id UUID,
  updated_by_username TEXT,
  due_date TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_notes_user ON public.notes (user_id);
CREATE INDEX IF NOT EXISTS idx_notes_patient ON public.notes (patient_id);

-- ---------------------------------------------------------------------------
-- Admin-Aktivitätslog (pro Zeile: handelnder Benutzer = user_id)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_activity (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  action TEXT NOT NULL,
  actor_username TEXT NOT NULL DEFAULT '',
  patient_id TEXT NOT NULL DEFAULT '',
  patient_name TEXT NOT NULL DEFAULT '',
  note_id TEXT NOT NULL DEFAULT '',
  note_title TEXT NOT NULL DEFAULT '',
  note_type TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_user_activity_user_at ON public.user_activity (user_id, at DESC);

-- ---------------------------------------------------------------------------
-- Hilfsfunktion: aktiver Admin?
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_admin(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = uid AND p.role = 'admin' AND p.is_active = true
  );
$$;

-- ---------------------------------------------------------------------------
-- Neuer Auth-User → Profil (Username/Rolle aus user_metadata)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uname TEXT;
  rrole TEXT;
BEGIN
  uname := COALESCE(NEW.raw_user_meta_data->>'username', split_part(NEW.email, '@', 1));
  rrole := COALESCE(NEW.raw_user_meta_data->>'role', 'user');
  IF rrole NOT IN ('admin', 'user') THEN
    rrole := 'user';
  END IF;
  INSERT INTO public.profiles (id, username, role, is_active)
  VALUES (NEW.id, uname, rrole, true)
  ON CONFLICT (id) DO UPDATE SET
    username = EXCLUDED.username,
    role = EXCLUDED.role;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

-- ---------------------------------------------------------------------------
-- RLS aktivieren
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity ENABLE ROW LEVEL SECURITY;

-- profiles
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT USING (
    id = auth.uid() OR public.is_active_admin(auth.uid())
  );

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS profiles_update_admin ON public.profiles;
CREATE POLICY profiles_update_admin ON public.profiles
  FOR UPDATE USING (public.is_active_admin(auth.uid()))
  WITH CHECK (true);

-- patients
DROP POLICY IF EXISTS patients_all_own ON public.patients;
CREATE POLICY patients_all_own ON public.patients
  FOR ALL USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- notes
DROP POLICY IF EXISTS notes_all_own ON public.notes;
CREATE POLICY notes_all_own ON public.notes
  FOR ALL USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- user_activity
DROP POLICY IF EXISTS user_activity_select ON public.user_activity;
CREATE POLICY user_activity_select ON public.user_activity
  FOR SELECT USING (
    user_id = auth.uid() OR public.is_active_admin(auth.uid())
  );

DROP POLICY IF EXISTS user_activity_insert_own ON public.user_activity;
CREATE POLICY user_activity_insert_own ON public.user_activity
  FOR INSERT WITH CHECK (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Realtime (öffentliche Replikation)
-- ---------------------------------------------------------------------------
ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
ALTER PUBLICATION supabase_realtime ADD TABLE public.patients;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notes;
ALTER PUBLICATION supabase_realtime ADD TABLE public.user_activity;

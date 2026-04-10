/**
 * Edge Function: Admin legt Benutzer an / bearbeitet (Supabase Auth + profiles).
 * Benötigt Secret SUPABASE_SERVICE_ROLE_KEY (automatisch in Functions).
 *
 * Aufruf: supabase.functions.invoke('admin-users', { body: { ... } })
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function slugEmailUsername(username: string): string {
  const s = username
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return s || 'user'
}

function toEmail(username: string, domain: string): string {
  return `${slugEmailUsername(username)}@${domain}`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const authDomain =
      (Deno.env.get('AUTH_EMAIL_DOMAIN') ?? 'pflegenotizen.local').trim().toLowerCase() ||
      'pflegenotizen.local'

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const adminClient = createClient(supabaseUrl, serviceKey)

    const {
      data: { user: caller },
    } = await userClient.auth.getUser()
    if (!caller) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { data: callerProfile, error: profErr } = await userClient
      .from('profiles')
      .select('role, is_active')
      .eq('id', caller.id)
      .single()

    if (profErr || !callerProfile?.is_active || callerProfile.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const body = await req.json()
    const action = body?.action as string

    if (action === 'create') {
      const username = String(body?.username ?? '').trim()
      const password = String(body?.password ?? '')
      const role = body?.role === 'admin' ? 'admin' : 'user'
      if (!username || !password) {
        return new Response(JSON.stringify({ error: 'username und password erforderlich' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const { data: exists } = await adminClient
        .from('profiles')
        .select('id')
        .ilike('username', username)
        .maybeSingle()
      if (exists) {
        return new Response(JSON.stringify({ error: 'Benutzername existiert bereits' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const email = toEmail(username, authDomain)
      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username, role },
      })
      if (createErr || !created.user) {
        return new Response(JSON.stringify({ error: createErr?.message ?? 'createUser fehlgeschlagen' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      await adminClient.from('profiles').upsert({
        id: created.user.id,
        username,
        role,
        is_active: true,
      })

      return new Response(JSON.stringify({ id: created.user.id, email }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (action === 'update') {
      const userId = String(body?.userId ?? '')
      if (!userId) {
        return new Response(JSON.stringify({ error: 'userId fehlt' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const username = body?.username != null ? String(body.username).trim() : null
      const role = body?.role === 'admin' ? 'admin' : body?.role === 'user' ? 'user' : null
      const isActive = typeof body?.isActive === 'boolean' ? body.isActive : null
      const password = body?.password != null ? String(body.password) : null

      if (username) {
        const { data: dupe } = await adminClient
          .from('profiles')
          .select('id')
          .ilike('username', username)
          .neq('id', userId)
          .maybeSingle()
        if (dupe) {
          return new Response(JSON.stringify({ error: 'Benutzername bereits vergeben' }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          })
        }
      }

      const emailUpdate = username ? toEmail(username, authDomain) : undefined

      if (emailUpdate || password) {
        const { error: authUpdErr } = await adminClient.auth.admin.updateUserById(userId, {
          ...(emailUpdate ? { email: emailUpdate } : {}),
          ...(password ? { password } : {}),
        })
        if (authUpdErr) {
          return new Response(JSON.stringify({ error: authUpdErr.message }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          })
        }
      }

      const patch: Record<string, unknown> = {}
      if (username) patch.username = username
      if (role) patch.role = role
      if (isActive !== null) patch.is_active = isActive

      if (Object.keys(patch).length > 0) {
        const { error: pErr } = await adminClient.from('profiles').update(patch).eq('id', userId)
        if (pErr) {
          return new Response(JSON.stringify({ error: pErr.message }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          })
        }
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    return new Response(JSON.stringify({ error: 'Unbekannte action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})

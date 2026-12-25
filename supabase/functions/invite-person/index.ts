// Invites a new person, or sends a fresh link to someone who hasn't joined yet.
// This runs on Supabase's servers. It is the only code that uses the secret key.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import { parseInvite } from './validate.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: cors })

/** Supabase provides these. The second name is the older one, kept as a fallback. */
function key(dictionary: string, legacy: string): string {
  const all = Deno.env.get(dictionary)
  const value = all ? JSON.parse(all).default : undefined
  return value ?? Deno.env.get(legacy)!
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })

  const url = Deno.env.get('SUPABASE_URL')!
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } }

  // 1. Ask the database, as the caller, whether they may manage people.
  const caller = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), {
    ...noSession,
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const { data: permissions, error: whoError } = await caller.rpc('my_permissions')
  if (whoError || !(permissions as string[]).includes('people.manage')) {
    return reply(403, { error: 'Only an admin can invite people.' })
  }

  // 2. Check what was sent.
  let invite
  try {
    invite = parseInvite(await req.json())
  } catch (e) {
    return reply(400, { error: e instanceof SyntaxError ? 'Nothing to send.' : (e as Error).message })
  }

  // 3. From here on, use the secret key.
  const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), noSession)

  if (invite.kind === 'resend') {
    const { data: person } = await admin
      .from('people').select('user_id').eq('id', invite.personId).eq('active', true).maybeSingle()
    if (!person?.user_id) return reply(404, { error: 'That person was not found.' })
    const { data: login } = await admin.auth.admin.getUserById(person.user_id)
    if (!login.user?.email) return reply(404, { error: 'That person was not found.' })
    if (login.user.last_sign_in_at) return reply(409, { error: 'They have already joined.' })
    const { error } = await admin.auth.admin.inviteUserByEmail(login.user.email)
    return error ? emailFailed(error) : reply(200, { ok: true })
  }

  // Add the person first, so an unknown role or bad value stops us before any email goes out.
  const { email, ...details } = invite.person
  const { data: row, error: rowError } = await admin.from('people').insert(details).select('id').single()
  if (rowError) {
    return rowError.code === '23503'
      ? reply(400, { error: 'Choose a role from the list.' })
      : serverError('add person', rowError)
  }

  const { data: login, error } = await admin.auth.admin.inviteUserByEmail(email)
  if (error) {
    await admin.from('people').delete().eq('id', row.id)
    return error.code === 'email_exists'
      ? reply(409, { error: 'Someone with that email already has an account.' })
      : emailFailed(error)
  }

  const { error: linkError } = await admin.from('people').update({ user_id: login.user.id }).eq('id', row.id)
  if (linkError) {
    await admin.from('people').delete().eq('id', row.id)
    // 23505: this login already belongs to someone who was invited before and hasn't joined.
    if (linkError.code === '23505') {
      return reply(409, { error: 'That email was already invited. Use Resend instead.' })
    }
    await admin.auth.admin.deleteUser(login.user.id)
    return serverError('link login', linkError)
  }

  return reply(201, { ok: true, person_id: row.id })
})

// Logs hold only an error code, never a name or email.
function emailFailed(error: { code?: string; status?: number }) {
  console.error('invite email failed', error.code, error.status)
  return error.status === 429
    ? reply(429, { error: 'Too many emails just now. Try again in a little while.' })
    : reply(502, { error: 'The invitation email could not be sent. Check the email settings in Supabase.' })
}
function serverError(step: string, error: { code?: string }) {
  console.error(step, 'failed', error.code)
  return reply(500, { error: 'Something went wrong. Nothing was saved.' })
}

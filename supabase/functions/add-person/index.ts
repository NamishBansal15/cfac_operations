// Adds a person who may sign in with Google, or fixes the email of someone who hasn't joined yet.
// This runs on Supabase's servers. It is the only code that uses the secret key.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import { parseRequest } from './validate.ts'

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
    return reply(403, { error: 'Only an admin can add people.' })
  }

  // 2. Check what was sent.
  let wanted
  try {
    wanted = parseRequest(await req.json())
  } catch (e) {
    return reply(400, { error: e instanceof SyntaxError ? 'Nothing to send.' : (e as Error).message })
  }

  // 3. From here on, use the secret key.
  const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), noSession)

  if (wanted.kind === 'change-email') {
    const { data: person } = await admin
      .from('people').select('user_id').eq('id', wanted.personId).maybeSingle()
    const { data: login } = person?.user_id ? await admin.auth.admin.getUserById(person.user_id) : { data: null }
    if (!login?.user) return reply(404, { error: 'That person was not found.' })
    // Once they have signed in, the account is theirs. Changing it could hand it to someone else.
    if (login.user.last_sign_in_at) return reply(409, { error: 'They have already joined, so their email can’t change.' })
    // Swap the unused login for a new one, so the mistyped email can never get in.
    const { data: fresh, error } = await admin.auth.admin.createUser({ email: wanted.email, email_confirm: true })
    if (error) return loginError(error)
    const { error: swapError } = await admin
      .from('people').update({ user_id: fresh.user.id }).eq('id', wanted.personId)
    if (swapError) {
      await admin.auth.admin.deleteUser(fresh.user.id)
      return serverError('swap login', swapError)
    }
    const { error: oldError } = await admin.auth.admin.deleteUser(login.user.id)
    if (oldError) console.error('delete old login failed', oldError.code) // Harmless: it belongs to no one.
    return reply(200, { ok: true })
  }

  // Add the person first, so an unknown role or bad value stops us before a login exists.
  const { email, ...details } = wanted.person
  const { data: row, error: rowError } = await admin.from('people').insert(details).select('id').single()
  if (rowError) {
    return rowError.code === '23503'
      ? reply(400, { error: 'Choose a role from the list.' })
      : serverError('add person', rowError)
  }

  // Sign-ups are off, so Google only lets in emails that already have a login. This makes that login.
  const { data: login, error } = await admin.auth.admin.createUser({ email, email_confirm: true })
  if (error) {
    await admin.from('people').delete().eq('id', row.id)
    return loginError(error)
  }

  const { error: linkError } = await admin.from('people').update({ user_id: login.user.id }).eq('id', row.id)
  if (linkError) {
    await admin.from('people').delete().eq('id', row.id)
    await admin.auth.admin.deleteUser(login.user.id)
    return serverError('link login', linkError)
  }

  return reply(201, { ok: true, person_id: row.id })
})

function loginError(error: { code?: string }) {
  return error.code === 'email_exists'
    ? reply(409, { error: 'Someone with that email was already added.' })
    : serverError('save login', error)
}
// Logs hold only an error code, never a name or email.
function serverError(step: string, error: { code?: string }) {
  console.error(step, 'failed', error.code)
  return reply(500, { error: 'Something went wrong. Nothing was saved.' })
}

// Gives someone who forgot their password a temporary one, for an admin to pass on.
// This runs on Supabase's servers. It is the only code that uses the secret key.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } })

/** Supabase provides these. The second name is the older one, kept as a fallback. */
function key(dictionary: string, legacy: string): string {
  const all = Deno.env.get(dictionary)
  const value = all ? JSON.parse(all).default : undefined
  return value ?? Deno.env.get(legacy)!
}

/** Something like "kq7m-x4tp-9wzd-h3vn". Leaves out letters that look alike. */
function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789' // 31 characters
  let out = ''
  while (out.length < 16) {
    const [n] = crypto.getRandomValues(new Uint8Array(1))
    if (n < 248) out += letters[n % 31] // 248 is 8 x 31, so every character is equally likely.
  }
  return out.match(/.{4}/g)!.join('-')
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
    return reply(403, { error: 'Only an admin can reset a password.' })
  }

  // 2. Find the person.
  const body = await req.json().catch(() => null)
  const id = typeof body?.person_id === 'string' ? body.person_id : ''
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return reply(400, { error: 'That person was not found.' })
  const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), noSession)
  const { data: person } = await admin.from('people').select('user_id').eq('id', id).maybeSingle()
  if (!person?.user_id) return reply(404, { error: 'That person was not found.' })

  // 3. Set the new password.
  const password = temporaryPassword()
  const { error } = await admin.auth.admin.updateUserById(person.user_id, { password })
  if (error) {
    console.error('reset failed', error.code) // Never logs a name, email or password.
    return reply(500, { error: 'Something went wrong. Their password was not changed.' })
  }
  return reply(200, { password })
})

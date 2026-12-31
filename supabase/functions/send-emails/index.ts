// Sends the emails waiting in the outbox, through a small Google script that runs in the team's Gmail.
// The app calls this after something changes. It takes no input, so nobody can use it to send their own email.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const SITE = 'https://namishbansal15.github.io/cfac_operations/'
const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } })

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

  const caller = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), {
    ...noSession,
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const { data: access } = await caller.rpc('my_access')
  if (access !== 'active') return reply(403, { error: 'Sign in first.' })

  // An admin adds these three in Supabase (docs/EMAIL.md). Until then, emails wait and the app still works.
  const [script, token, team] = ['MAIL_SCRIPT_URL', 'MAIL_TOKEN', 'MAIL_TEAM_ADDRESS'].map((name) => Deno.env.get(name) ?? '')
  if (!script.startsWith('https://script.google.com/') || !token || !team) return reply(200, { ready: false })

  const server = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), noSession)
  const { data: emails, error } = await server.rpc('claim_emails')
  if (error) {
    console.error('claiming failed', error.code)
    return reply(500, { error: 'Something went wrong.' })
  }
  const results = await Promise.all((emails as { id: number; address: string | null; subject: string; body: string }[]).map(async (e) => {
    try {
      const answer = await fetch(script, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, to: e.address ?? team, subject: e.subject, body: `${e.body}\n\n${SITE}` }),
        signal: AbortSignal.timeout(20_000),
      })
      // Google answers 200 even when the script fails, so the script has to say it worked.
      if ((await answer.json())?.sent !== true) throw new Error('refused')
      await server.rpc('email_sent', { email: e.id })
      return true
    } catch {
      console.error('email not sent', e.id) // Never logs an address or what it says.
      return false
    }
  }))
  return reply(200, { ready: true, sent: results.filter(Boolean).length, failed: results.filter((r) => !r).length })
})

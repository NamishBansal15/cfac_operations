import { execFileSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import pg from 'pg'

// Everything here talks to the temporary local Supabase started by `npx supabase start`.
// The addresses are read from it, so these tests can never reach the live project.
const status = JSON.parse(
  execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
) as Record<string, string>

export const API_URL = status.API_URL!
export const MAIL_URL = status.MAILPIT_URL ?? status.INBUCKET_URL!
const PUBLISHABLE = status.PUBLISHABLE_KEY!
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL)) throw new Error('Refusing to test a database that is not local.')

const options = { auth: { persistSession: false, autoRefreshToken: false } }
export const visitor = () => createClient(API_URL, PUBLISHABLE, options)
export const server = createClient(API_URL, status.SECRET_KEY!, options)

export const PASSWORD = 'correct-horse-battery'

export async function sql<T extends pg.QueryResultRow>(query: string, values: unknown[] = []): Promise<T[]> {
  const db = new pg.Client(status.DB_URL)
  await db.connect()
  try {
    return (await db.query<T>(query, values)).rows
  } finally {
    await db.end()
  }
}

export async function emptyDatabase() {
  await sql('truncate public.people; delete from auth.users;')
  await fetch(`${MAIL_URL}/api/v1/messages`, { method: 'DELETE' })
}

export type Member = { id: string; email: string; client: SupabaseClient }

/** Creates a login (and, unless role is null, a person) and signs in as them. */
export async function member(name: string, role: string | null, active = true): Promise<Member> {
  const email = `${name.toLowerCase()}@example.com`
  const { data, error } = await server.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
  if (error) throw error
  let id = ''
  if (role) {
    const added = await server.from('people').insert({ name, role_key: role, active, user_id: data.user.id }).select('id').single()
    if (added.error) throw added.error
    id = added.data.id
  }
  const client = visitor()
  const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (signedIn.error) throw signedIn.error
  return { id, email, client }
}

export const person = async (id: string) => (await sql('select * from public.people where id = $1', [id]))[0]

export type Mail = { to: string; subject: string; tokenHash: string; type: string }
/** Reads the fake inbox. No real email is ever sent. */
export async function inbox(): Promise<Mail[]> {
  const list = (await (await fetch(`${MAIL_URL}/api/v1/messages`)).json()) as { messages: { ID: string }[] }
  return Promise.all(
    list.messages.map(async ({ ID }) => {
      const m = (await (await fetch(`${MAIL_URL}/api/v1/message/${ID}`)).json()) as {
        To: { Address: string }[]; Subject: string; HTML: string
      }
      const link = m.HTML.replaceAll('&amp;', '&').match(/#\/welcome\?token_hash=([^&"]+)&type=(\w+)/)
      return { to: m.To[0]!.Address, subject: m.Subject, tokenHash: link?.[1] ?? '', type: link?.[2] ?? '' }
    }),
  )
}

/** Just after starting, Supabase may still send its default emails. Waits until it uses ours. */
export async function emailTemplatesReady() {
  await emptyDatabase()
  await member('Tess', 'volunteer')
  for (let tries = 0; tries < 20; tries++) {
    await visitor().auth.resetPasswordForEmail('tess@example.com')
    if ((await inbox()).some((m) => m.type === 'recovery')) return
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw new Error('Supabase never picked up supabase/templates.')
}

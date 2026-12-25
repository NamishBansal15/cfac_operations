import { execFileSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import pg from 'pg'
import { makeCode } from '../fake-google.mjs'

// Everything here talks to the temporary local Supabase started by `npx supabase start`.
// The addresses are read from it, so these tests can never reach the live project.
const status = JSON.parse(
  execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
) as Record<string, string>

export const API_URL = status.API_URL!
const PUBLISHABLE = status.PUBLISHABLE_KEY!
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL)) throw new Error('Refusing to test a database that is not local.')

const options = { auth: { persistSession: false, autoRefreshToken: false } }
export const visitor = () => createClient(API_URL, PUBLISHABLE, options)
export const server = createClient(API_URL, status.SECRET_KEY!, options)

/** Goes through the whole Google-style sign-in. Returns a signed-in client, or the refusal code. */
export async function signIn(email: string, verified = true): Promise<{ client?: SupabaseClient; refused?: string }> {
  const start = await fetch(`${API_URL}/auth/v1/authorize?provider=keycloak`, { redirect: 'manual' })
  const google = new URL(start.headers.get('location')!)
  const back = new URL(google.searchParams.get('redirect_uri')!)
  back.search = new URLSearchParams({ code: makeCode(email, verified), state: google.searchParams.get('state')! }).toString()
  const end = new URL((await fetch(back, { redirect: 'manual' })).headers.get('location')!)
  const answer = new URLSearchParams(end.hash.slice(1))
  if (!answer.get('access_token')) return { refused: answer.get('error_code') ?? end.searchParams.get('error_code') ?? 'unknown' }
  const client = visitor()
  const { error } = await client.auth.setSession({
    access_token: answer.get('access_token')!, refresh_token: answer.get('refresh_token')!,
  })
  if (error) throw error
  return { client }
}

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
}

export type Member = { id: string; email: string; client: SupabaseClient }

/** Creates a login (and, unless role is null, a person) and signs in as them. */
export async function member(name: string, role: string | null, active = true): Promise<Member> {
  const email = `${name.toLowerCase()}@example.com`
  const { data, error } = await server.auth.admin.createUser({ email, email_confirm: true })
  if (error) throw error
  let id = ''
  if (role) {
    const added = await server.from('people').insert({ name, role_key: role, active, user_id: data.user.id }).select('id').single()
    if (added.error) throw added.error
    id = added.data.id
  }
  const { client, refused } = await signIn(email)
  if (!client) throw new Error(`Could not sign in: ${refused}`)
  return { id, email, client }
}

export const person = async (id: string) => (await sql('select * from public.people where id = $1', [id]))[0]

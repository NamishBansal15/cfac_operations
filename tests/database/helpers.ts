import { execFileSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import pg from 'pg'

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
  // "replica" skips triggers, which is the only way to empty a log that refuses to be emptied.
  await sql(`set session_replication_role = replica;
    delete from public.sales; delete from public.hours; delete from public.print_files; delete from public.course_progress; delete from public.quiz_questions; delete from public.course_steps;
    update public.settings set value = 0 where key in ('course_required', 'before_donated');
    delete from public.outbox; delete from public.deliveries; delete from public.task_work; delete from public.tasks; delete from public.assignments;
    delete from public.person_printers; delete from public.printers; delete from public.weighings; delete from public.movements; delete from public.batches; delete from public.items;
    delete from public.holders where kind <> 'outside'; delete from public.people;
    update public.part_sizes set grams = null, minutes = null;
    set session_replication_role = origin;
    delete from auth.users;`)
}

export type Member = { id: string; email: string; client: SupabaseClient }

/** Creates a login (and, unless role is null, a person) and signs in as them. */
export async function member(name: string, role: string | null, active = true): Promise<Member> {
  const email = `${name.toLowerCase()}@example.com`
  const { data, error } = await server.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
  if (error) throw error
  let id = ''
  if (role) {
    const added = await sql<{ id: string }>(
      'insert into public.people (name, role_key, active, user_id) values ($1, $2, $3, $4) returning id',
      [name, role, active, data.user.id],
    )
    id = added[0]!.id
  }
  const client = visitor()
  const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (signedIn.error) throw signedIn.error
  return { id, email, client }
}

export const person = async (id: string) => (await sql('select * from public.people where id = $1', [id]))[0]

/** A person's or an outside holder's ID, such as "delivery" or "used". */
export const holderOf = async (who: Member | string) =>
  (await sql<{ id: string }>(
    typeof who === 'string' ? 'select id from public.holders where key = $1' : 'select id from public.holders where person_id = $1',
    [typeof who === 'string' ? who : who.id],
  ))[0]!.id

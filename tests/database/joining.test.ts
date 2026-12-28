import { beforeEach, expect, test } from 'vitest'
import { API_URL, emptyDatabase, member, PASSWORD, person, sql, visitor, type Member } from './helpers.ts'

let admin: Member, volunteer: Member
beforeEach(async () => {
  await emptyDatabase()
  admin = await member('Ada', 'admin')
  volunteer = await member('Vera', 'volunteer')
})

async function join(name = 'Leo', email = 'leo@example.com', extra: object = {}) {
  const client = visitor()
  const { data, error } = await client.auth.signUp({ email, password: PASSWORD, options: { data: { name, ...extra } } })
  if (error) throw error
  return { client, id: data.user!.id }
}
const approve = (who: Member['client'], id: string, role = 'volunteer', name = 'Leo') =>
  who.rpc('approve_person', { waiting_user: id, person_name: name, person_role: role })

test('a new account sees and changes nothing until an admin approves it', async () => {
  // Claiming a role while signing up must make no difference.
  const leo = await join('Leo', 'leo@example.com', { role_key: 'admin', role: 'admin', active: true })
  for (const table of ['people', 'roles', 'role_permissions']) {
    expect((await leo.client.from(table).select('*')).data).toEqual([])
  }
  expect((await leo.client.rpc('people_accounts')).data).toEqual([])
  expect((await leo.client.rpc('people_waiting')).data).toEqual([])
  expect((await approve(leo.client, leo.id, 'admin')).error?.message).toBe('NOT_ALLOWED')
  expect((await leo.client.from('people').insert({ name: 'Leo', user_id: leo.id, role_key: 'admin' })).error).not.toBeNull()
  expect(await sql('select 1 from people')).toHaveLength(2)

  expect((await admin.client.rpc('people_waiting')).data).toMatchObject([{ user_id: leo.id, name: 'Leo', email: 'leo@example.com' }])
  const approved = await approve(admin.client, leo.id)
  expect(approved.error).toBeNull()
  expect(await person(approved.data)).toMatchObject({ name: 'Leo', role_key: 'volunteer', active: true })
  expect((await leo.client.from('people').select('name')).data).toHaveLength(3)
  expect((await leo.client.rpc('my_permissions')).data).toEqual(['stock.add'])
  expect((await admin.client.rpc('people_waiting')).data).toEqual([])
})

test('a volunteer cannot see, approve or reject waiting accounts', async () => {
  const leo = await join()
  expect((await volunteer.client.rpc('people_waiting')).data).toEqual([])
  expect((await approve(volunteer.client, leo.id)).error?.message).toBe('NOT_ALLOWED')
  expect((await volunteer.client.rpc('reject_person', { waiting_user: leo.id })).error?.message).toBe('NOT_ALLOWED')
  expect(await sql('select 1 from people')).toHaveLength(2)
  expect(await sql('select 1 from auth.users')).toHaveLength(3)
})

test('a visitor cannot approve or reject', async () => {
  const leo = await join()
  expect((await approve(visitor(), leo.id)).error).not.toBeNull()
  expect((await visitor().rpc('reject_person', { waiting_user: leo.id })).error).not.toBeNull()
  expect(await sql('select 1 from auth.users')).toHaveLength(3)
})

test('rejecting removes a waiting account, but never a person on the team', async () => {
  const leo = await join()
  expect((await admin.client.rpc('reject_person', { waiting_user: leo.id })).error).toBeNull()
  expect((await visitor().auth.signInWithPassword({ email: 'leo@example.com', password: PASSWORD })).error).not.toBeNull()
  const [vera] = await sql<{ user_id: string }>('select user_id from people where id = $1', [volunteer.id])
  await admin.client.rpc('reject_person', { waiting_user: vera!.user_id })
  expect(await sql('select 1 from auth.users')).toHaveLength(2)
})

test('approving needs a real role and name, and works only once', async () => {
  const leo = await join()
  expect((await approve(admin.client, leo.id, 'boss')).error).not.toBeNull()
  expect((await approve(admin.client, leo.id, 'volunteer', ' ')).error).not.toBeNull()
  expect((await approve(admin.client, '11111111-1111-4111-8111-111111111111')).error).not.toBeNull()
  expect(await sql('select 1 from people')).toHaveLength(2)
  expect((await approve(admin.client, leo.id)).error).toBeNull()
  expect((await approve(admin.client, leo.id, 'admin')).error).not.toBeNull()
  expect(await sql(`select 1 from people where role_key = 'admin'`)).toHaveLength(1)
})

test('short passwords and taken emails are refused', async () => {
  expect((await visitor().auth.signUp({ email: 'new@example.com', password: 'short' })).error).not.toBeNull()
  expect((await visitor().auth.signUp({ email: volunteer.email, password: 'another-password' })).error?.code).toBe('user_already_exists')
  expect((await visitor().auth.signInWithPassword({ email: volunteer.email, password: PASSWORD })).error).toBeNull()
})

test('an admin can give someone a temporary password, and nobody else can', async () => {
  const reset = (who: Member, id: string) => who.client.functions.invoke('reset-password', { body: { person_id: id } })
  expect((await reset(volunteer, admin.id)).error?.context.status).toBe(403)
  const res = await fetch(`${API_URL}/functions/v1/reset-password`, { method: 'POST', body: JSON.stringify({ person_id: admin.id }) })
  expect(res.status).toBe(401)
  expect((await visitor().auth.signInWithPassword({ email: admin.email, password: PASSWORD })).error).toBeNull()

  const { data, error } = await reset(admin, volunteer.id)
  expect(error).toBeNull()
  expect(data.password).toMatch(/^([a-z2-9]{4}-){3}[a-z2-9]{4}$/)
  expect((await visitor().auth.signInWithPassword({ email: volunteer.email, password: data.password })).error).toBeNull()
  expect((await visitor().auth.signInWithPassword({ email: volunteer.email, password: PASSWORD })).error).not.toBeNull()
  expect((await reset(admin, 'nope')).error?.context.status).toBe(400)
})

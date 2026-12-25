import { beforeEach, expect, test } from 'vitest'
import { API_URL, emptyDatabase, member, person, signIn, sql, type Member } from './helpers.ts'

let admin: Member, volunteer: Member
beforeEach(async () => {
  await emptyDatabase()
  admin = await member('Ada', 'admin')
  volunteer = await member('Vera', 'volunteer')
})

const add = async (who: Member, body: object) => {
  const { data, error } = await who.client.functions.invoke('add-person', { body })
  return error ? { status: error.context.status as number, ...(await error.context.json()) } : { status: 200, ...data }
}
const leo = { name: 'Leo', email: 'Leo@example.com', role_key: 'volunteer', skills: ['Assembly'], equipment: [] }
const account = async (id: string) =>
  ((await admin.client.rpc('people_accounts')).data as { person_id: string }[]).find((a) => a.person_id === id)

test('an admin adds someone, who then signs in with Google', async () => {
  expect((await signIn('leo@example.com')).refused).toBe('signup_disabled')
  const { person_id } = await add(admin, leo)
  expect(await account(person_id)).toMatchObject({ email: 'leo@example.com', joined: false })

  const { client } = await signIn('leo@example.com')
  expect((await client!.from('people').select('name')).data).toHaveLength(3)
  expect((await client!.rpc('my_permissions')).data).toEqual([])
  expect(await account(person_id)).toMatchObject({ joined: true })
  expect(await sql('select 1 from auth.users')).toHaveLength(3)
})

test('an email Google has not verified does not get in', async () => {
  await add(admin, leo)
  const { client } = await signIn('leo@example.com', false)
  const seen = client ? (await client.from('people').select('name')).data : []
  expect(seen).toEqual([])
})

test('a volunteer and a visitor cannot add anyone', async () => {
  expect(await add(volunteer, { ...leo, role_key: 'admin' })).toMatchObject({ status: 403 })
  expect(await add(volunteer, { change_email_of: admin.id, email: volunteer.email })).toMatchObject({ status: 403 })
  const res = await fetch(`${API_URL}/functions/v1/add-person`, { method: 'POST', body: JSON.stringify(leo) })
  expect(res.status).toBe(401)
  expect(await sql('select 1 from people')).toHaveLength(2)
  expect(await sql('select 1 from auth.users')).toHaveLength(2)
})

test('bad requests save nothing', async () => {
  expect(await add(admin, { ...leo, email: 'nope' })).toMatchObject({ status: 400 })
  expect(await add(admin, { ...leo, role_key: 'boss' })).toMatchObject({ status: 400 })
  expect(await add(admin, { ...leo, email: volunteer.email })).toMatchObject({ status: 409 })
  expect(await sql('select 1 from people')).toHaveLength(2)
  expect(await sql('select 1 from auth.users')).toHaveLength(2)
})

test('a mistyped email can be fixed until the person joins', async () => {
  const { person_id } = await add(admin, { ...leo, email: 'loe@example.com' })
  expect(await add(admin, { change_email_of: person_id, email: volunteer.email })).toMatchObject({ status: 409 })
  expect(await add(admin, { change_email_of: person_id, email: 'leo@example.com' })).toMatchObject({ ok: true })
  expect((await signIn('loe@example.com')).refused).toBe('signup_disabled')
  expect((await signIn('leo@example.com')).client).toBeDefined()
  expect(await add(admin, { change_email_of: person_id, email: 'other@example.com' })).toMatchObject({ status: 409 })
  expect(await person(person_id)).toMatchObject({ name: 'Leo', active: true })
})

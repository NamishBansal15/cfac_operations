import { beforeAll, beforeEach, expect, test } from 'vitest'
import { API_URL, emailTemplatesReady, emptyDatabase, inbox, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, volunteer: Member
beforeAll(emailTemplatesReady)
beforeEach(async () => {
  await emptyDatabase()
  admin = await member('Ada', 'admin')
  volunteer = await member('Vera', 'volunteer')
})

const invite = async (who: { client: Member['client'] }, body: object) => {
  const { data, error } = await who.client.functions.invoke('invite-person', { body })
  return error ? { status: error.context.status as number, ...(await error.context.json()) } : { status: 200, ...data }
}
const leo = { name: 'Leo', email: 'leo@example.com', role_key: 'volunteer', skills: ['Assembly'], equipment: [] }

test('an admin invites someone, who chooses a password and signs in', async () => {
  expect(await invite(admin, leo)).toMatchObject({ ok: true })
  const [mail] = await inbox()
  expect(mail).toMatchObject({ to: leo.email, type: 'invite' })
  expect((await admin.client.rpc('people_accounts')).data).toContainEqual(expect.objectContaining({ email: leo.email, joined: false }))

  const browser = visitor()
  const accepted = await browser.auth.verifyOtp({ token_hash: mail!.tokenHash, type: 'invite' })
  expect(accepted.error).toBeNull()
  expect((await browser.auth.updateUser({ password: 'too-short' })).error).not.toBeNull()
  expect((await browser.auth.updateUser({ password: 'a-long-new-password' })).error).toBeNull()

  const later = visitor()
  expect((await later.auth.signInWithPassword({ email: leo.email, password: 'a-long-new-password' })).error).toBeNull()
  expect((await later.from('people').select('name')).data).toHaveLength(3)
  // The link works only once.
  expect((await visitor().auth.verifyOtp({ token_hash: mail!.tokenHash, type: 'invite' })).error).not.toBeNull()
  expect(await invite(admin, { resend_to: (await sql<{ id: string }>(`select id from people where name='Leo'`))[0]!.id })).toMatchObject({ status: 409 })
})

test('a volunteer and a visitor cannot invite', async () => {
  expect(await invite(volunteer, { ...leo, role_key: 'admin' })).toMatchObject({ status: 403 })
  const res = await fetch(`${API_URL}/functions/v1/invite-person`, { method: 'POST', body: JSON.stringify(leo) })
  expect(res.status).toBe(401)
  expect(await sql('select 1 from people')).toHaveLength(2)
  expect(await inbox()).toEqual([])
})

test('a resent invitation works', async () => {
  const { person_id } = await invite(admin, leo)
  await new Promise((r) => setTimeout(r, 1100)) // Supabase allows one email a second per person.
  expect(await invite(admin, { resend_to: person_id })).toMatchObject({ ok: true })
  const mails = await inbox()
  expect(mails).toHaveLength(2)
  expect((await visitor().auth.verifyOtp({ token_hash: mails[0]!.tokenHash, type: 'invite' })).error).toBeNull()
})

test('bad invitations save nothing', async () => {
  expect(await invite(admin, { ...leo, email: 'nope' })).toMatchObject({ status: 400 })
  expect(await invite(admin, { ...leo, role_key: 'boss' })).toMatchObject({ status: 400 })
  expect(await invite(admin, { ...leo, email: volunteer.email })).toMatchObject({ status: 409 })
  expect(await sql('select 1 from people')).toHaveLength(2)
  expect(await inbox()).toEqual([])
})

test('inviting the same email twice keeps one person', async () => {
  await invite(admin, leo)
  await new Promise((r) => setTimeout(r, 1100))
  expect(await invite(admin, { ...leo, name: 'Leo Again' })).toMatchObject({ status: 409 })
  expect(await sql('select 1 from people')).toHaveLength(3)
})

test('a password reset link works, and an unknown email gives nothing away', async () => {
  expect((await visitor().auth.resetPasswordForEmail(volunteer.email)).error).toBeNull()
  expect((await visitor().auth.resetPasswordForEmail('nobody@example.com')).error).toBeNull()
  const mails = await inbox()
  expect(mails).toHaveLength(1)
  expect(mails[0]).toMatchObject({ to: volunteer.email, type: 'recovery' })
  expect((await visitor().auth.verifyOtp({ token_hash: mails[0]!.tokenHash, type: 'recovery' })).error).toBeNull()
})

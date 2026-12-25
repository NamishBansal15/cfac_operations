import { beforeEach, expect, test } from 'vitest'
import { emptyDatabase, member, person, server, sql, type Member } from './helpers.ts'

let ada: Member
beforeEach(async () => {
  await emptyDatabase()
  ada = await member('Ada', 'admin')
})

test('the only admin cannot be demoted or deactivated, or lose their login', async () => {
  for (const change of [{ role_key: 'volunteer' }, { active: false }]) {
    const r = await ada.client.from('people').update(change).eq('id', ada.id).select()
    expect(r.error?.message).toBe('LAST_ADMIN')
  }
  await expect(sql('delete from auth.users where email = $1', [ada.email])).rejects.toThrow('LAST_ADMIN')
  expect(await person(ada.id)).toMatchObject({ role_key: 'admin', active: true })
})

test('the only admin can still edit their own name', async () => {
  expect((await ada.client.from('people').update({ name: 'Ada L' }).eq('id', ada.id)).error).toBeNull()
})

test('an added admin who has never signed in does not count', async () => {
  const { data } = await server.auth.admin.createUser({ email: 'ivy@example.com' })
  await sql(`insert into public.people (name, role_key, user_id) values ('Ivy', 'admin', $1)`, [data.user!.id])
  const r = await ada.client.from('people').update({ active: false }).eq('id', ada.id)
  expect(r.error?.message).toBe('LAST_ADMIN')
})

test('two admins who demote each other at the same moment leave one admin', async () => {
  const bea = await member('Bea', 'admin')
  for (let i = 0; i < 10; i++) {
    await Promise.all([
      ada.client.from('people').update({ role_key: 'volunteer' }).eq('id', bea.id),
      bea.client.from('people').update({ role_key: 'volunteer' }).eq('id', ada.id),
    ])
    expect(await sql(`select 1 from public.people where role_key = 'admin'`)).toHaveLength(1)
    await sql(`update public.people set role_key = 'admin'`)
  }
})

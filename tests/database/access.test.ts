import { beforeAll, describe, expect, test } from 'vitest'
import { emptyDatabase, member, person, sql, visitor, type Member } from './helpers.ts'

let admin: Member, volunteer: Member, other: Member, deactivated: Member, stranger: Member

beforeAll(async () => {
  await emptyDatabase()
  admin = await member('Ada', 'admin')
  volunteer = await member('Vera', 'volunteer')
  other = await member('Otto', 'volunteer')
  deactivated = await member('Dina', 'admin', false)
  stranger = await member('Stan', null)
})

describe('every table', () => {
  test('has row-level security turned on', async () => {
    const open = await sql(`select relname from pg_class
      where relnamespace = 'public'::regnamespace and relkind in ('r','p') and not relrowsecurity`)
    expect(open).toEqual([])
  })

  test('gives nothing to people who are not signed in', async () => {
    const grants = await sql(`select table_name, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon','PUBLIC')`)
    expect(grants).toEqual([])
    const functions = await sql(`select proname from pg_proc
      where pronamespace = 'public'::regnamespace and has_function_privilege('anon', oid, 'execute')`)
    expect(functions).toEqual([])
  })

  test('a table added later starts private', async () => {
    await sql('create table public.later (id int)')
    const [r] = await sql<{ s: boolean; a: boolean }>(`select has_table_privilege('authenticated','public.later','select') s,
      has_table_privilege('anon','public.later','select') a`)
    await sql('drop table public.later')
    expect(r).toEqual({ s: false, a: false })
  })
})

describe('a volunteer', () => {
  test('sees people and roles', async () => {
    const people = await volunteer.client.from('people').select('name')
    expect(people.data).toHaveLength(4)
    expect((await volunteer.client.from('roles').select('key')).data).toHaveLength(2)
  })

  // A blocked edit can come back as "success, zero rows", so each test looks at the data afterwards.
  test('cannot make themselves an admin', async () => {
    const r = await volunteer.client.from('people').update({ role_key: 'admin' }).eq('id', volunteer.id).select()
    expect(r.data ?? []).toEqual([])
    expect((await person(volunteer.id))!.role_key).toBe('volunteer')
  })

  test('cannot edit themselves or anyone else', async () => {
    for (const target of [volunteer, other, admin]) {
      const before = await person(target.id)
      await volunteer.client.from('people').update({ name: 'Changed', skills: ['x'], active: false }).eq('id', target.id)
      expect(await person(target.id)).toEqual(before)
    }
  })

  test('cannot add or delete people', async () => {
    expect((await volunteer.client.from('people').insert({ name: 'Extra', role_key: 'admin' })).error).not.toBeNull()
    expect((await volunteer.client.from('people').delete().eq('id', other.id)).error).not.toBeNull()
    expect(await sql('select 1 from public.people')).toHaveLength(4)
  })

  test('cannot read emails', async () => {
    expect((await volunteer.client.rpc('people_accounts')).data).toEqual([])
    expect((await volunteer.client.schema('auth').from('users').select('email')).error).not.toBeNull()
  })

  test('cannot change roles or what they allow', async () => {
    const c = volunteer.client
    expect((await c.from('role_permissions').insert({ role_key: 'volunteer', permission: 'people.manage' })).error).not.toBeNull()
    expect((await c.from('role_permissions').delete().eq('role_key', 'admin')).error).not.toBeNull()
    expect((await c.from('roles').insert({ key: 'boss', name: 'Boss' })).error).not.toBeNull()
    expect((await c.from('roles').update({ name: 'X' }).eq('key', 'admin')).error).not.toBeNull()
    expect(await sql('select * from public.role_permissions order by permission, role_key')).toEqual([
      { role_key: 'admin', permission: 'guides.manage' },
      { role_key: 'admin', permission: 'hours.manage' },
      { role_key: 'admin', permission: 'people.manage' },
      { role_key: 'admin', permission: 'sales.manage' },
      { role_key: 'admin', permission: 'stock.add' },
      { role_key: 'volunteer', permission: 'stock.add' },
      { role_key: 'admin', permission: 'stock.manage' },
      { role_key: 'admin', permission: 'tasks.manage' },
    ])
    expect((await c.rpc('my_permissions')).data).toEqual(['stock.add'])
  })
})

describe('an admin', () => {
  test('sees emails and edits people', async () => {
    const accounts = await admin.client.rpc('people_accounts')
    expect(accounts.data).toHaveLength(4)
    expect(accounts.data).toContainEqual({ person_id: volunteer.id, email: volunteer.email })
    const r = await admin.client.from('people').update({ skills: ['Printing'], equipment: ['3D printer'] }).eq('id', other.id).select()
    expect(r.error).toBeNull()
    expect(await person(other.id)).toMatchObject({ skills: ['Printing'], equipment: ['3D printer'] })
  })

  test('still cannot add or delete rows directly, or move a login to someone else', async () => {
    const c = admin.client
    expect((await c.from('people').insert({ name: 'Extra' })).error).not.toBeNull()
    expect((await c.from('people').delete().eq('id', other.id)).error).not.toBeNull()
    expect((await c.from('people').update({ user_id: null }).eq('id', other.id)).error).not.toBeNull()
    expect((await c.from('role_permissions').insert({ role_key: 'volunteer', permission: 'people.manage' })).error).not.toBeNull()
    expect(await sql('select 1 from public.people')).toHaveLength(4)
  })
})

describe('someone without access', () => {
  test('a deactivated admin and a login with no person see and change nothing', async () => {
    for (const who of [deactivated, stranger]) {
      for (const table of ['people', 'roles', 'role_permissions']) {
        expect((await who.client.from(table).select('*')).data).toEqual([])
      }
      expect((await who.client.rpc('my_permissions')).data).toEqual([])
      expect((await who.client.rpc('people_accounts')).data).toEqual([])
      await who.client.from('people').update({ active: true, role_key: 'admin' }).neq('name', '')
    }
    expect(await person(deactivated.id)).toMatchObject({ active: false })
    expect(await person(other.id)).toMatchObject({ role_key: 'volunteer' })
  })

  test('a visitor is refused everywhere', async () => {
    const v = visitor()
    for (const table of ['people', 'roles', 'role_permissions']) {
      expect((await v.from(table).select('*')).error).not.toBeNull()
    }
    expect((await v.rpc('people_accounts')).error).not.toBeNull()
  })

  test('each account can learn only its own standing', async () => {
    const standing = async (m: Member) => (await m.client.rpc('my_access')).data
    expect(await standing(volunteer)).toBe('active')
    expect(await standing(deactivated)).toBe('deactivated')
    expect(await standing(stranger)).toBe('waiting')
    expect((await visitor().rpc('my_access')).error).not.toBeNull()
  })

  test('deactivating someone locks them out at once, even if they are signed in', async () => {
    expect((await other.client.from('people').select('id')).data).toHaveLength(4)
    await admin.client.from('people').update({ active: false }).eq('id', other.id)
    expect((await other.client.from('people').select('id')).data).toEqual([])
    await admin.client.from('people').update({ active: true }).eq('id', other.id)
  })
})

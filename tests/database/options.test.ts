import { beforeEach, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member
beforeEach(async () => {
  await emptyDatabase()
  await sql("delete from colors where name like 'Test%'; delete from filaments where brand like 'Test%'")
  ;[admin, vera] = [await member('Ada', 'admin'), await member('Vera', 'volunteer')]
})
const add = async (details: object) => {
  const { data, error } = await admin.client.rpc('add_item', { details })
  expect(error).toBeNull()
  return data as string
}
const item = async (id: string) => (await sql('select * from items where id = $1', [id]))[0]

test('starts with only PLA, and four glitter colors for Protopasta', async () => {
  expect(await sql("select 1 from filaments where material <> 'PLA'")).toEqual([])
  expect((await vera.client.from('filaments').select('color').eq('brand', 'Protopasta').order('color')).data?.map((f) => f.color))
    .toEqual(['Glitter Blue', 'Glitter Green', 'Glitter Red', 'Glitter White'])
})

test('only admins change the lists, and nobody deletes from them', async () => {
  const color = { kind: 'part', name: 'Test Teal', swatch: '#008080' }
  const filament = { brand: 'Test', material: 'PLA', color: 'Teal', swatch: '#008080' }
  for (const who of [visitor(), vera.client]) {
    expect((await who.from('colors').insert(color)).error).not.toBeNull()
    expect((await who.from('filaments').insert(filament)).error).not.toBeNull()
  }
  expect((await admin.client.from('colors').insert(color)).error).toBeNull()
  expect((await admin.client.from('filaments').insert(filament)).error).toBeNull()
  expect((await admin.client.from('colors').insert({ ...color, name: 'test teal' })).error?.code).toBe('23505')
  await vera.client.from('colors').update({ name: 'Test X' }).eq('name', 'Test Teal')
  expect((await admin.client.from('colors').delete().eq('name', 'Test Teal')).error).not.toBeNull()
  expect(await sql("select 1 from colors where name = 'Test Teal'")).toHaveLength(1)
  expect((await visitor().from('colors').select('*')).data ?? []).toEqual([])
  const gone = await member('Gil', 'admin', false)
  expect((await gone.client.from('filaments').select('*')).data).toEqual([])
})

test('renaming a color renames its items, and only those', async () => {
  await admin.client.from('colors').insert([
    { kind: 'part', name: 'Test Teal', swatch: '#008080' }, { kind: 'switch', name: 'Test Teal', swatch: '#008080' }])
  const flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Test Teal', color: 'Test Teal', swatch: '#008080' })
  const done = await add({ category_key: 'finished', type_key: 'clicker', name: 'Pink', color: 'Pink', bud_color: 'Test Teal', switch_color: 'Test Teal' })
  const key = await add({ category_key: 'switches', name: 'Test Teal', color: 'Test Teal', swatch: '#008080' })
  const { error } = await admin.client.from('colors').update({ name: 'Test Sea', swatch: '#00aaaa' }).eq('kind', 'part').eq('name', 'Test Teal')
  expect(error).toBeNull()
  expect(await item(flower)).toMatchObject({ name: 'Test Sea', color: 'Test Sea', swatch: '#00aaaa' })
  expect(await item(done)).toMatchObject({ name: 'Pink', color: 'Pink', bud_color: 'Test Sea', bud_swatch: '#00aaaa', switch_color: 'Test Teal' })
  expect(await item(key)).toMatchObject({ name: 'Test Teal', swatch: '#008080' })
})

test('renaming a filament renames its spools, and a removed one can’t be added by volunteers', async () => {
  await admin.client.from('filaments').insert({ brand: 'Test', material: 'PLA', color: 'Teal', swatch: '#008080' })
  const V = await holderOf(vera)
  const spool = { category_key: 'filament', name: 'Test PLA Teal', brand: 'Test', material: 'PLA', color: 'Teal', full_amount: 1000 }
  const first = await vera.client.rpc('add_item', { details: spool, holder: V, amount: 900 })
  expect(first.error).toBeNull()
  await admin.client.from('filaments').update({ color: 'Sea', active: false }).eq('brand', 'Test')
  expect(await item(first.data)).toMatchObject({ name: 'Test PLA Sea', color: 'Sea' })
  const again = await vera.client.rpc('add_item', { details: { ...spool, name: 'Test PLA Sea', color: 'Sea' }, holder: V, amount: 900 })
  expect(again.error?.message).toBe('NOT_ALLOWED')
})

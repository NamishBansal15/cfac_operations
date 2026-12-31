import { beforeEach, describe, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member, otto: Member
let A: string, V: string, O: string, delivery: string, used: string, donated: string
let flower: string, spool: string

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera, otto] = [await member('Ada', 'admin'), await member('Vera', 'volunteer'), await member('Otto', 'volunteer')]
  ;[A, V, O, delivery, used, donated] = await Promise.all([admin, vera, otto, 'delivery', 'used', 'donated'].map(holderOf)) as
    [string, string, string, string, string, string]
  flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Blue', color: 'Blue', low_at: 10 }, A, 50)
  spool = await add({ category_key: 'filament', name: 'Test PLA, Blue', brand: 'Test', material: 'PLA', color: 'Blue', full_amount: 1000, low_at: 200 }, V, 800)
})

async function add(details: object, holder?: string, amount?: number) {
  const { data, error } = await admin.client.rpc('add_item', { details, holder, amount })
  if (error) throw error
  return data as string
}
const log = (who: Member['client'], item: string, amount: number, giver: string, receiver: string) =>
  who.rpc('log_movement', { item, amount, giver, receiver })
const setCount = (who: Member['client'], item: string, holder: string, counted: number) =>
  who.rpc('set_count', { item, holder, counted })
const held = async (item: string, holder: string) =>
  ((await admin.client.from('holdings').select('quantity').eq('item_id', item).eq('holder_id', holder).maybeSingle()).data?.quantity ?? 0) as number
const rows = async () => (await sql<{ n: number }>('select count(*)::int n from movements'))[0]!.n

describe('counts', () => {
  test('are the sum of the log', async () => {
    await log(admin.client, flower, 20, A, V)
    await log(admin.client, flower, 5, V, O)
    await log(admin.client, flower, 3, V, donated)
    await log(admin.client, flower, 7, delivery, V)
    expect([await held(flower, A), await held(flower, V), await held(flower, O)]).toEqual([30, 19, 5])
    // Everything that came in, minus everything that left, is what people hold.
    const [t] = await sql<{ ok: boolean }>(`select (select sum(quantity) from holdings) =
      (select sum(case when f.kind='outside' then quantity else -quantity end) from movements m
       join holders f on f.id=m.from_holder join holders t on t.id=m.to_holder
       where f.kind='outside' or t.kind='outside') ok`)
    expect(t!.ok).toBe(true)
  })

  test('cannot go below zero', async () => {
    const r = await log(admin.client, flower, 51, A, V)
    expect(r.error).toMatchObject({ message: 'NOT_ENOUGH', details: '50' })
    expect((await log(admin.client, flower, 1, V, A)).error?.message).toBe('NOT_ENOUGH')
    expect(await held(flower, A)).toBe(50)
  })

  test('cannot go below zero when many people save at once', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => log(admin.client, flower, 5, A, V)))
    expect(results.filter((r) => !r.error)).toHaveLength(10)
    expect([await held(flower, A), await held(flower, V)]).toEqual([0, 50])
  })

  test('only accept positive whole numbers and sensible directions', async () => {
    for (const bad of [0, -5, 1.5, 1_000_001]) expect((await log(admin.client, flower, bad, A, V)).error).not.toBeNull()
    expect((await log(admin.client, flower, 1, A, A)).error).not.toBeNull()
    expect((await log(admin.client, flower, 1, donated, A)).error?.message).toBe('BAD_MOVE')
    expect((await log(admin.client, flower, 1, A, delivery)).error?.message).toBe('BAD_MOVE')
    expect((await log(admin.client, flower, 1, delivery, donated)).error?.message).toBe('BAD_MOVE')
    expect(await rows()).toBe(2)
  })
})

describe('the log', () => {
  test('cannot be changed or deleted, even from the Supabase dashboard', async () => {
    await expect(sql('update movements set quantity = 1')).rejects.toThrow('LOG_IS_PERMANENT')
    await expect(sql('delete from movements')).rejects.toThrow('LOG_IS_PERMANENT')
    await expect(sql('truncate movements cascade')).rejects.toThrow('LOG_IS_PERMANENT')
    await expect(sql('insert into movements (item_id, quantity, from_holder, to_holder, logged_by) values ($1, 99, $2, $3, $4)',
      [flower, V, O, admin.id])).rejects.toThrow('NOT_ENOUGH')
  })

  test('records who, what, when, from and to', async () => {
    await log(admin.client, flower, 4, A, V)
    const { data } = await vera.client.from('history').select('*').order('id', { ascending: false }).limit(1).single()
    expect(data).toMatchObject({ quantity: 4, item_name: 'Blue', from_name: 'Ada', to_name: 'Vera', logged_by_name: 'Ada', reversed: false })
    expect(Date.now() - new Date(data!.logged_at).getTime()).toBeLessThan(60_000)
  })

  test('mistakes are reversed once, with an opposite row', async () => {
    const { data: id } = await log(admin.client, flower, 10, A, donated)
    expect((await admin.client.rpc('reverse_movement', { movement: id })).error).toBeNull()
    expect(await held(flower, A)).toBe(50)
    expect((await admin.client.from('history').select('reversed').eq('id', id).single()).data).toEqual({ reversed: true })
    expect((await admin.client.rpc('reverse_movement', { movement: id })).error).not.toBeNull()
    const [last] = await sql<{ id: string }>('select max(id) id from movements')
    expect((await admin.client.rpc('reverse_movement', { movement: last!.id })).error?.message).toBe('BAD_REVERSAL')
  })

  test('a reversal cannot take stock that has already moved on', async () => {
    const { data: id } = await log(admin.client, flower, 10, A, V)
    await log(admin.client, flower, 10, V, donated)
    expect((await admin.client.rpc('reverse_movement', { movement: id })).error?.message).toBe('NOT_ENOUGH')
  })
})

describe('setting a count', () => {
  test('logs the difference as a correction for parts', async () => {
    expect((await setCount(admin.client, flower, A, 47)).data).toBe(-3)
    expect((await setCount(admin.client, flower, A, 60)).data).toBe(13)
    expect((await setCount(admin.client, flower, A, 60)).data).toBe(0)
    expect(await held(flower, A)).toBe(60)
    expect((await admin.client.from('history').select('from_name, to_name').order('id', { ascending: false }).limit(2)).data)
      .toEqual([{ from_name: 'Count fixed', to_name: 'Ada' }, { from_name: 'Ada', to_name: 'Count fixed' }])
  })

  test('logs filament going down as used, and a volunteer may do that for their own', async () => {
    expect((await setCount(vera.client, spool, V, 650)).data).toBe(-150)
    expect(await held(spool, V)).toBe(650)
    expect((await vera.client.from('history').select('to_name, logged_by_name').order('id', { ascending: false }).limit(1)).data)
      .toEqual([{ to_name: 'Used', logged_by_name: 'Vera' }])
    // They can undo their own entry, but nobody else's.
    const [last] = await sql<{ id: string }>('select max(id) id from movements')
    expect((await otto.client.rpc('reverse_movement', { movement: last!.id })).error?.message).toBe('NOT_ALLOWED')
    expect((await vera.client.rpc('reverse_movement', { movement: last!.id })).error).toBeNull()
    expect(await held(spool, V)).toBe(800)
  })

  test('refuses everything else from a volunteer', async () => {
    await log(admin.client, flower, 5, A, V)
    const before = await rows()
    expect((await setCount(vera.client, spool, V, 1001)).error?.message).toBe('NOT_ALLOWED') // more than a full spool
    expect((await setCount(otto.client, spool, V, 100)).error?.message).toBe('NOT_ALLOWED') // someone else's
    expect((await setCount(vera.client, flower, V, 1)).error?.message).toBe('NOT_ALLOWED') // parts, not filament
    expect((await setCount(admin.client, spool, V, -1)).error?.message).toBe('BAD_COUNT')
    expect((await setCount(admin.client, spool, used, 5)).error?.message).toBe('BAD_MOVE')
    expect(await rows()).toBe(before)
  })
})

describe('items', () => {
  test('are saved with their first stock, or not at all', async () => {
    const r = await admin.client.rpc('add_item', { details: { category_key: 'buds', name: 'Yellow', color: 'Yellow' }, holder: A, amount: -4 })
    expect(r.error).not.toBeNull()
    expect(await sql(`select 1 from items where category_key = 'buds'`)).toEqual([])
  })

  test('cannot be added twice, but two identical spools can', async () => {
    await expect(add({ category_key: 'flowers', type_key: 'clicker', name: 'blue', color: 'blue' })).rejects.toMatchObject({ code: '23505' })
    await add({ category_key: 'flowers', type_key: 'spinner', name: 'Blue', color: 'Blue' })
    await add({ category_key: 'filament', name: 'Test PLA, Blue', brand: 'Test', material: 'PLA', color: 'Blue', full_amount: 1000 }, V, 1000)
  })

  test('can bring a new category, reusing one that already exists', async () => {
    await add({ new_category: 'Packaging', name: 'Small box' })
    await add({ new_category: 'packaging', name: 'Large box' })
    await add({ new_category: 'supplies', name: 'Glue' })
    expect(await sql(`select c.name, i.name item from items i join categories c on c.key = i.category_key
      where i.name in ('Small box', 'Large box', 'Glue') order by i.name`)).toEqual([
      { name: 'Supplies', item: 'Glue' }, { name: 'Packaging', item: 'Large box' }, { name: 'Packaging', item: 'Small box' }])
    await sql(`delete from items where name like '% box'; delete from categories where name = 'Packaging'`)
  })

  test('can be edited by admins, and hidden only when none are left', async () => {
    const edit = (c: Member['client'], change: object) => c.from('items').update(change).eq('id', flower).select('id')
    expect((await edit(admin.client, { low_at: 20 })).data).toHaveLength(1)
    expect((await edit(admin.client, { active: false })).error?.message).toBe('STILL_IN_STOCK')
    expect((await edit(admin.client, { category_key: 'filament' })).error).not.toBeNull()
    await setCount(admin.client, flower, A, 0)
    expect((await edit(admin.client, { active: false })).data).toHaveLength(1)
  })
})

describe('access', () => {
  test('a volunteer adds new stock to themselves, and undoes their own mistakes', async () => {
    const blue = (await admin.client.rpc('add_item', { details: { category_key: 'switches', name: 'Blue' } })).data
    const { data: id, error } = await log(vera.client, blue, 7, delivery, V)
    expect(error).toBeNull()
    expect(await held(blue, V)).toBe(7)
    expect((await vera.client.rpc('reverse_movement', { movement: id })).error).toBeNull()
    expect(await held(blue, V)).toBe(0)
    // What we make ourselves has to be logged as printed, so its filament is counted.
    expect((await log(vera.client, flower, 7, delivery, V)).error?.message).toBe('NOT_ALLOWED')
  })

  test('a volunteer cannot add stock to others or log it any other way', async () => {
    const before = await rows()
    for (const receiver of [A, O]) expect((await log(vera.client, flower, 1, delivery, receiver)).error?.message).toBe('NOT_ALLOWED')
    for (const key of ['start', 'correction']) {
      expect((await log(vera.client, flower, 1, await holderOf(key), V)).error?.message).toBe('NOT_ALLOWED')
    }
    for (const key of ['donated', 'lost', 'correction']) {
      expect((await log(vera.client, spool, 1, V, await holderOf(key))).error?.message).toBe('NOT_ALLOWED')
    }
    expect(await rows()).toBe(before)
  })

  test('a volunteer adds a spool they have, but no other new items', async () => {
    const full = { category_key: 'filament', name: 'Protopasta PLA Glitter Red', brand: 'Protopasta', material: 'PLA', color: 'Glitter Red', full_amount: 1000 }
    const addAs = (details: object, holder: string | null, amount: number | null) =>
      vera.client.rpc('add_item', { details, holder, amount })
    const r = await addAs(full, V, 900)
    expect(r.error).toBeNull()
    expect(await held(r.data, V)).toBe(900)
    const items = async () => (await sql<{ n: number }>('select count(*)::int n from items'))[0]!.n
    const before = await items()
    for (const [details, holder, amount] of [
      [{ ...full, material: 'PETG' }, V, 900], [{ ...full, color: 'Pink' }, V, 900], // not on the team's list
      [full, O, 900], [full, null, null], [full, V, 0],
      [{ category_key: 'buds', name: 'X' }, V, 5], [{ new_category: 'Filament', name: 'X' }, V, 5], [{ ...full, new_category: 'Mine' }, V, 5],
    ] as [object, string | null, number | null][]) {
      expect((await addAs(details, holder, amount)).error?.message).toBe('NOT_ALLOWED')
    }
    expect(await items()).toBe(before)
  })

  test('a volunteer sees stock but cannot change the rest', async () => {
    const c = vera.client
    expect((await c.from('holdings').select('*')).data).toHaveLength(2)
    expect((await c.from('items').select('id')).data).toHaveLength(2)
    expect((await log(c, flower, 1, A, V)).error?.message).toBe('NOT_ALLOWED')
    expect((await c.rpc('add_item', { details: { category_key: 'buds', name: 'X' } })).error?.message).toBe('NOT_ALLOWED')
    const [first] = await sql<{ id: string }>('select min(id) id from movements')
    expect((await c.rpc('reverse_movement', { movement: first!.id })).error?.message).toBe('NOT_ALLOWED')
    expect((await c.from('items').update({ low_at: 1 }).eq('id', flower).select()).data).toEqual([])
    expect((await sql('select low_at from items where id = $1', [flower]))[0]).toEqual({ low_at: 10 })
  })

  test('nobody can write to the tables directly, not even an admin', async () => {
    const row = { item_id: flower, quantity: 5, from_holder: delivery, to_holder: A, logged_by: admin.id }
    for (const c of [admin.client, vera.client]) {
      expect((await c.from('movements').insert(row)).error).not.toBeNull()
      expect((await c.from('movements').update({ quantity: 1 }).gt('id', 0)).error).not.toBeNull()
      expect((await c.from('movements').delete().gt('id', 0)).error).not.toBeNull()
      expect((await c.from('holders').insert({ kind: 'place', name: 'X' })).error).not.toBeNull()
      expect((await c.from('categories').delete().eq('key', 'buds')).error).not.toBeNull()
    }
    expect(await rows()).toBe(2)
  })

  test('visitors, waiting and deactivated accounts see nothing', async () => {
    const waiting = await member('Wade', null)
    const gone = await member('Gil', 'admin', false)
    for (const t of ['categories', 'product_types', 'items', 'holders', 'movements', 'holder_list', 'holdings', 'history']) {
      expect((await visitor().from(t).select('*')).error).not.toBeNull()
      expect((await waiting.client.from(t).select('*')).data).toEqual([])
      expect((await gone.client.from(t).select('*')).data).toEqual([])
    }
    for (const who of [waiting, gone]) {
      expect((await log(who.client, flower, 1, A, V)).error?.message).toBe('NOT_ALLOWED')
      expect((await setCount(who.client, spool, V, 0)).error?.message).toBe('NOT_ALLOWED')
      expect((await who.client.rpc('reverse_movement', { movement: 999999 })).error?.message).toBe('NOT_ALLOWED')
    }
  })
})

import { randomUUID } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member
let A: string, V: string
let flower: string, bud: string, blue: string, spool: string

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera] = [await member('Ada', 'admin'), await member('Vera', 'volunteer')]
  ;[A, V] = [await holderOf(admin), await holderOf(vera)]
  const add = async (details: object, amount?: number) =>
    (await admin.client.rpc('add_item', { details, holder: amount ? V : null, amount })).data as string
  flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Blue' })
  bud = await add({ category_key: 'buds', type_key: 'clicker', name: 'Yellow' })
  blue = await add({ category_key: 'switches', name: 'Blue' })
  spool = await add({ category_key: 'filament', name: 'Test PLA Blue', full_amount: 1000 }, 500)
})

type Things = { item: string; quantity?: number }[]
const log = (who: Member['client'], source: string, holder: string, things: Things, request: string = randomUUID()) =>
  who.rpc('log_new_stock', { request, source, holder, things })
const held = async (item: string, holder: string) =>
  Number((await sql<{ n: string }>('select coalesce(sum(quantity), 0) n from holdings where item_id = $1 and holder_id = $2', [item, holder]))[0]!.n)
const rows = async () => (await sql<{ n: number }>('select count(*)::int n from movements'))[0]!.n

test('a volunteer logs what they printed and received', async () => {
  expect(await log(vera.client, 'printed', V, [{ item: flower, quantity: 12 }, { item: bud, quantity: 9 }])).toMatchObject({ error: null, data: 2 })
  expect((await log(vera.client, 'delivery', V, [{ item: blue, quantity: 100 }])).error).toBeNull()
  expect([await held(flower, V), await held(bud, V), await held(blue, V)]).toEqual([12, 9, 100])
  const { data } = await vera.client.from('history').select('from_name, to_name').eq('item_id', flower)
  expect(data).toEqual([{ from_name: 'Printed', to_name: 'Vera' }])
})

test('only for themselves, unless they manage stock', async () => {
  expect((await log(vera.client, 'printed', A, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  expect((await log(admin.client, 'printed', V, [{ item: flower, quantity: 1 }])).error).toBeNull()
  const waiting = await member('Wade', null)
  const gone = await member('Gil', 'volunteer', false)
  expect((await log(visitor(), 'printed', V, [{ item: flower, quantity: 1 }])).error).not.toBeNull()
  for (const who of [waiting, gone]) {
    expect((await log(who.client, 'printed', V, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  }
  expect((await log(gone.client, 'printed', await holderOf(gone), [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
})

test('saves everything or nothing, and refuses what makes no sense', async () => {
  const before = await rows()
  const ok = { item: flower, quantity: 5 }
  for (const [source, holder, things] of [
    ['printed', V, [ok, { item: blue, quantity: 5 }]], // nobody prints switches
    ['printed', V, [ok, { item: spool, quantity: 5 }]],
    ['delivery', V, [ok, { item: spool, quantity: 5 }]], // a new spool is a new item
    ['delivery', V, [ok, { item: bud, quantity: 0 }]], ['delivery', V, [ok, { item: bud, quantity: -3 }]],
    ['delivery', V, [ok, { item: bud }]], ['delivery', V, [ok, ok]], ['delivery', V, []],
    ['delivery', V, [ok, { item: randomUUID(), quantity: 1 }]],
    ['start', V, [ok]], ['correction', V, [ok]], ['donated', V, [ok]],
  ] as [string, string, Things][]) expect((await log(vera.client, source, holder, things)).error).not.toBeNull()
  expect((await log(admin.client, 'delivery', await holderOf('donated'), [ok])).error).not.toBeNull()
  expect(await rows()).toBe(before)
})

test('saving twice counts once, and a mistake can be undone', async () => {
  const request = randomUUID()
  const things = [{ item: flower, quantity: 5 }]
  const all = await Promise.all([1, 2, 3].map(() => log(vera.client, 'printed', V, things, request)))
  expect(all.map((r) => r.error)).toEqual([null, null, null])
  expect(await held(flower, V)).toBe(5)
  expect((await log(vera.client, 'printed', V, [{ item: flower, quantity: 6 }], request)).error?.message).toBe('ALREADY_SAVED')
  expect((await log(vera.client, 'delivery', V, things, request)).error?.message).toBe('ALREADY_SAVED')
  const [last] = await sql<{ id: string }>('select max(id) id from movements')
  expect((await vera.client.rpc('reverse_movement', { movement: last!.id })).error).toBeNull()
  expect(await held(flower, V)).toBe(0)
})

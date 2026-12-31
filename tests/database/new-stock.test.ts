import { randomUUID } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member
let A: string, V: string
let red: string, brown: string, blue: string, spool: string, flower: string

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera] = [await member('Ada', 'admin'), await member('Vera', 'volunteer')]
  ;[A, V] = [await holderOf(admin), await holderOf(vera)]
  const add = async (details: object, amount?: number) =>
    (await admin.client.rpc('add_item', { details, holder: amount ? V : null, amount })).data as string
  red = await add({ category_key: 'switches', name: 'Red' })
  brown = await add({ category_key: 'switches', name: 'Brown' })
  blue = await add({ category_key: 'switches', name: 'Blue' })
  flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Blue' })
  spool = await add({ category_key: 'filament', name: 'Test PLA Blue', full_amount: 1000 }, 500)
})

type Things = { item: string; quantity?: number }[]
const log = (who: Member['client'], source: string, holder: string, things: Things, request: string = randomUUID()) =>
  who.rpc('log_new_stock', { request, source, holder, things })
const held = async (item: string, holder: string) =>
  Number((await sql<{ n: string }>('select coalesce(sum(quantity), 0) n from holdings where item_id = $1 and holder_id = $2', [item, holder]))[0]!.n)
const rows = async () => (await sql<{ n: number }>('select count(*)::int n from movements'))[0]!.n

test('a volunteer logs what they received', async () => {
  expect(await log(vera.client, 'delivery', V, [{ item: red, quantity: 12 }, { item: brown, quantity: 9 }])).toMatchObject({ error: null, data: 2 })
  expect((await log(vera.client, 'delivery', V, [{ item: blue, quantity: 100 }])).error).toBeNull()
  expect([await held(red, V), await held(brown, V), await held(blue, V)]).toEqual([12, 9, 100])
  const { data } = await vera.client.from('history').select('from_name, to_name').eq('item_id', red)
  expect(data).toEqual([{ from_name: 'New stock', to_name: 'Vera' }])
})

test('only for themselves, unless they manage stock', async () => {
  expect((await log(vera.client, 'delivery', A, [{ item: red, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  expect((await log(admin.client, 'delivery', V, [{ item: red, quantity: 1 }])).error).toBeNull()
  const waiting = await member('Wade', null)
  const gone = await member('Gil', 'volunteer', false)
  expect((await log(visitor(), 'delivery', V, [{ item: red, quantity: 1 }])).error).not.toBeNull()
  for (const who of [waiting, gone]) {
    expect((await log(who.client, 'delivery', V, [{ item: red, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  }
  expect((await log(gone.client, 'delivery', await holderOf(gone), [{ item: red, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
})

test('saves everything or nothing, and refuses what makes no sense', async () => {
  const before = await rows()
  const ok = { item: red, quantity: 5 }
  for (const [source, holder, things] of [
    ['printed', V, [ok]], ['delivery', V, [ok, { item: flower, quantity: 5 }]], // we print flowers ourselves
    ['delivery', V, [ok, { item: spool, quantity: 5 }]], // a new spool is a new item
    ['delivery', V, [ok, { item: brown, quantity: 0 }]], ['delivery', V, [ok, { item: brown, quantity: -3 }]],
    ['delivery', V, [ok, { item: brown }]], ['delivery', V, [ok, ok]], ['delivery', V, []],
    ['delivery', V, [ok, { item: randomUUID(), quantity: 1 }]],
    ['start', V, [ok]], ['correction', V, [ok]], ['donated', V, [ok]],
  ] as [string, string, Things][]) expect((await log(vera.client, source, holder, things)).error).not.toBeNull()
  expect((await log(admin.client, 'delivery', await holderOf('donated'), [ok])).error).not.toBeNull()
  expect(await rows()).toBe(before)
})

test('saving twice counts once, and a mistake can be undone', async () => {
  const request = randomUUID()
  const things = [{ item: red, quantity: 5 }]
  const all = await Promise.all([1, 2, 3].map(() => log(vera.client, 'delivery', V, things, request)))
  expect(all.map((r) => r.error)).toEqual([null, null, null])
  expect(await held(red, V)).toBe(5)
  expect((await log(vera.client, 'delivery', V, [{ item: red, quantity: 6 }], request)).error?.message).toBe('ALREADY_SAVED')
  const [last] = await sql<{ id: string }>('select max(id) id from movements')
  expect((await vera.client.rpc('reverse_movement', { movement: last!.id })).error).toBeNull()
  expect(await held(red, V)).toBe(0)
})

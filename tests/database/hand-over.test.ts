import { randomUUID } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member, otto: Member
let A: string, V: string, O: string
let flower: string, bud: string, spool: string

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera, otto] = [await member('Ada', 'admin'), await member('Vera', 'volunteer'), await member('Otto', 'volunteer')]
  ;[A, V, O] = [await holderOf(admin), await holderOf(vera), await holderOf(otto)]
  const add = async (details: object, holder: string, amount: number) =>
    (await admin.client.rpc('add_item', { details, holder, amount })).data as string
  flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Blue' }, V, 50)
  bud = await add({ category_key: 'buds', type_key: 'clicker', name: 'Yellow' }, V, 20)
  spool = await add({ category_key: 'filament', name: 'Test PLA Blue', full_amount: 1000 }, V, 640)
})

type Things = { item: string; quantity?: number }[]
const give = (who: Member['client'], giver: string, receiver: string, things: Things, request: string = randomUUID()) =>
  who.rpc('hand_over', { request, giver, receiver, things })
const held = async (item: string, holder: string) =>
  Number((await sql<{ n: string }>('select coalesce(sum(quantity), 0) n from holdings where item_id = $1 and holder_id = $2', [item, holder]))[0]!.n)
const rows = async () => (await sql<{ n: number }>('select count(*)::int n from movements'))[0]!.n

test('moves several things at once, and the total stays the same', async () => {
  const r = await give(vera.client, V, O, [{ item: flower, quantity: 12 }, { item: bud, quantity: 20 }])
  expect(r).toMatchObject({ error: null, data: 2 })
  expect([await held(flower, V), await held(flower, O), await held(bud, V), await held(bud, O)]).toEqual([38, 12, 0, 20])
})

test('a volunteer can log giving and getting, but not for two other people', async () => {
  expect((await give(vera.client, V, O, [{ item: flower, quantity: 1 }])).error).toBeNull()
  expect((await give(otto.client, V, O, [{ item: flower, quantity: 1 }])).error).toBeNull()
  expect((await give(otto.client, V, A, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  expect((await give(admin.client, V, O, [{ item: flower, quantity: 1 }])).error).toBeNull()
  expect(await held(flower, O)).toBe(3)
})

test('a volunteer can’t use it to add stock or take it out', async () => {
  const before = await rows()
  for (const key of ['delivery', 'start', 'correction', 'donated', 'used']) {
    const outside = await holderOf(key)
    expect((await give(vera.client, outside, V, [{ item: flower, quantity: 1 }])).error?.message).toBe('BAD_MOVE')
    expect((await give(vera.client, V, outside, [{ item: flower, quantity: 1 }])).error?.message).toBe('BAD_MOVE')
  }
  expect(await rows()).toBe(before)
})

test('saves everything or nothing', async () => {
  const before = await rows()
  const r = await give(vera.client, V, O, [{ item: flower, quantity: 5 }, { item: bud, quantity: 21 }])
  expect(r.error).toMatchObject({ message: 'NOT_ENOUGH', details: '20', hint: 'Yellow' })
  for (const bad of [
    [], [{ item: flower, quantity: 0 }], [{ item: flower, quantity: -5 }], [{ item: flower }],
    [{ item: randomUUID(), quantity: 1 }], [{ item: flower, quantity: 1 }, { item: flower, quantity: 1 }],
  ]) expect((await give(vera.client, V, O, bad)).error).not.toBeNull()
  expect((await give(vera.client, V, V, [{ item: flower, quantity: 1 }])).error?.message).toBe('BAD_MOVE')
  expect(await rows()).toBe(before)
})

test('a spool moves whole, with what’s left on it now', async () => {
  await vera.client.rpc('set_count', { item: spool, holder: V, counted: 600 })
  expect((await give(vera.client, V, O, [{ item: spool, quantity: 640 }])).error).toBeNull()
  expect([await held(spool, V), await held(spool, O)]).toEqual([0, 600])
  expect((await give(vera.client, V, O, [{ item: spool }])).error?.message).toBe('NOT_ENOUGH')
})

test('saving the same hand-over twice counts once', async () => {
  const request = randomUUID()
  const things = [{ item: flower, quantity: 5 }, { item: spool }]
  const both = await Promise.all([1, 2, 3].map(() => give(vera.client, V, O, things, request)))
  expect(both.map((r) => r.error)).toEqual([null, null, null])
  expect(await held(flower, O)).toBe(5)
  // A changed list, or someone else reusing the ID, is refused rather than quietly ignored.
  expect((await give(vera.client, V, O, [{ item: flower, quantity: 6 }, { item: spool }], request)).error?.message).toBe('ALREADY_SAVED')
  expect((await give(vera.client, V, O, [{ item: flower, quantity: 5 }], request)).error?.message).toBe('ALREADY_SAVED')
  expect((await give(otto.client, V, O, things, request)).error?.message).toBe('ALREADY_SAVED')
  expect(await held(flower, O)).toBe(5)
})

test('many hand-overs at once never go below zero or block each other', async () => {
  const list = [{ item: flower, quantity: 10 }, { item: bud, quantity: 1 }]
  const results = await Promise.all(Array.from({ length: 16 }, (_, i) =>
    give(i % 2 ? admin.client : vera.client, V, i % 3 ? O : A, i % 2 ? list : [...list].reverse())))
  expect(results.filter((r) => !r.error)).toHaveLength(5)
  expect(new Set(results.filter((r) => r.error).map((r) => r.error!.message))).toEqual(new Set(['NOT_ENOUGH']))
  expect([await held(flower, V), await held(bud, V)]).toEqual([0, 15])
})

test('someone deactivated gets nothing new, and an admin can collect what they have', async () => {
  const { data: id } = await admin.client.rpc('log_movement', { item: flower, amount: 5, giver: V, receiver: O })
  await admin.client.from('people').update({ active: false }).eq('id', vera.id)
  expect((await give(otto.client, O, V, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ACTIVE')
  expect((await admin.client.rpc('log_movement', { item: flower, amount: 1, giver: await holderOf('delivery'), receiver: V })).error?.message).toBe('NOT_ACTIVE')
  expect((await give(vera.client, V, O, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  expect((await give(otto.client, V, O, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
  // Their count can still be fixed, and mistakes undone.
  expect((await admin.client.rpc('set_count', { item: flower, holder: V, counted: 47 })).error).toBeNull()
  expect((await admin.client.rpc('reverse_movement', { movement: id })).error).toBeNull()
  expect((await give(admin.client, V, A, [{ item: flower, quantity: 52 }, { item: spool }])).error).toBeNull()
  expect(await held(flower, A)).toBe(52)
})

test('volunteers undo only hand-overs they logged', async () => {
  await give(vera.client, V, O, [{ item: flower, quantity: 5 }])
  const [last] = await sql<{ id: string }>('select max(id) id from movements')
  expect((await otto.client.rpc('reverse_movement', { movement: last!.id })).error?.message).toBe('NOT_ALLOWED')
  expect((await vera.client.rpc('reverse_movement', { movement: last!.id })).error).toBeNull()
  expect(await held(flower, V)).toBe(50)
})

test('visitors and waiting accounts can’t hand anything over', async () => {
  const waiting = await member('Wade', null)
  expect((await give(visitor(), V, O, [{ item: flower, quantity: 1 }])).error).not.toBeNull()
  expect((await give(waiting.client, V, O, [{ item: flower, quantity: 1 }])).error?.message).toBe('NOT_ALLOWED')
})

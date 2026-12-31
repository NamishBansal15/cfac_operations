import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member, otto: Member
let V: string, O: string
let flower: string, bud: string, red: string, spinFlower: string, spool: string, second: string, ottos: string

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera, otto] = [await member('Ada', 'admin'), await member('Vera', 'volunteer'), await member('Otto', 'volunteer')]
  ;[V, O] = [await holderOf(vera), await holderOf(otto)]
  const add = async (details: object, amount: number, holder = V) =>
    (await admin.client.rpc('add_item', { details, holder, amount })).data as string
  flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Blue', color: 'Blue', swatch: '#0000ff' }, 10)
  bud = await add({ category_key: 'buds', type_key: 'clicker', name: 'Yellow', color: 'Yellow' }, 8)
  red = await add({ category_key: 'switches', name: 'Red', color: 'Red' }, 30)
  spinFlower = await add({ category_key: 'flowers', type_key: 'spinner', name: 'Pink', color: 'Pink' }, 5)
  spool = await add({ category_key: 'filament', name: 'Test PLA Blue', full_amount: 1000 }, 100)
  second = await add({ category_key: 'filament', name: 'Test PLA Blue', full_amount: 1000 }, 500)
  ottos = await add({ category_key: 'filament', name: 'Test PLA Blue', full_amount: 1000 }, 500, O)
})

const held = async (item: string, holder: string) =>
  Number((await sql<{ n: string }>('select coalesce(sum(quantity), 0) n from holdings where item_id = $1 and holder_id = $2', [item, holder]))[0]!.n)
const rows = async () => (await sql<{ n: number }>('select count(*)::int n from movements'))[0]!.n
const last = async () => (await sql<{ id: string }>('select max(id) id from movements'))[0]!.id
const undo = (who: Member, movement: string) => who.client.rpc('reverse_movement', { movement })
const message = (r: { error: { message: string } | null }) => r.error?.message

describe('assembling', () => {
  const make = (who: Member, parts: (string | null)[], amount: number, holder = V, request: string = randomUUID()) =>
    who.client.rpc('assemble', { request, holder, parts, amount })

  test('uses up the parts and adds the finished clickers', async () => {
    const { data, error } = await make(vera, [flower, bud, red], 6)
    expect(error).toBeNull()
    expect([await held(flower, V), await held(bud, V), await held(red, V), await held(data, V)]).toEqual([4, 2, 24, 6])
    expect((await sql('select * from items where id = $1', [data]))[0]).toMatchObject({
      category_key: 'finished', type_key: 'clicker', name: 'Blue', color: 'Blue', bud_color: 'Yellow', switch_color: 'Red', swatch: '#0000ff',
    })
    expect((await make(vera, [red, flower, bud], 1)).data).toBe(data) // the same mix is the same item
  })

  test('spinners take no switch', async () => {
    const white = (await admin.client.rpc('add_item', { details: { category_key: 'buds', type_key: 'spinner', name: 'White', color: 'White' }, holder: V, amount: 5 })).data
    expect(message(await make(vera, [spinFlower, white, red], 1))).toBe('BAD_MOVE')
    expect((await make(vera, [spinFlower, white], 5)).error).toBeNull()
  })

  test('saves all of it or none, and refuses the wrong parts', async () => {
    const before = await rows()
    expect((await make(vera, [flower, bud, red], 9)).error).toMatchObject({ message: 'NOT_ENOUGH', details: '8', hint: 'Yellow' })
    for (const parts of [[flower, bud], [flower, red], [spinFlower, bud, red], [flower, bud, red, spinFlower], [flower, flower, red], [flower, bud, null], []]) {
      expect(message(await make(vera, parts, 1))).toBe('BAD_MOVE')
    }
    for (const n of [0, -1]) expect(message(await make(vera, [flower, bud, red], n))).toBe('BAD_MOVE')
    expect(await rows()).toBe(before)
    expect(await sql("select 1 from items where category_key = 'finished'")).toEqual([])
    expect(await sql('select 1 from batches')).toEqual([])
  })

  test('two people can’t use the same parts, and saving twice counts once', async () => {
    const all = await Promise.all([1, 2, 3].map(() => make(vera, [flower, bud, red], 4)))
    expect(all.filter((r) => !r.error)).toHaveLength(2)
    expect(await held(bud, V)).toBe(0)
    await undo(vera, await last())
    const request = randomUUID()
    await Promise.all([1, 2].map(() => make(vera, [flower, bud, red], 2, V, request)))
    expect(await held(bud, V)).toBe(2)
    expect(message(await make(vera, [flower, bud, red], 1, V, request))).toBe('ALREADY_SAVED')
  })

  test('undoing one row undoes all of it, once', async () => {
    const { data } = await make(vera, [flower, bud, red], 6)
    const first = (await sql<{ id: string }>("select min(m.id) id from movements m join batches b on b.id = m.request_id"))[0]!.id
    expect(message(await undo(otto, first))).toBe('NOT_ALLOWED')
    expect((await undo(vera, first)).error).toBeNull()
    expect([await held(flower, V), await held(bud, V), await held(red, V), await held(data, V)]).toEqual([10, 8, 30, 0])
    expect((await undo(vera, first)).error).not.toBeNull()
    expect(await held(flower, V)).toBe(10)
  })

  test('can’t be undone after the finished ones were given away', async () => {
    const { data } = await make(vera, [flower, bud, red], 6)
    const made = await last()
    await vera.client.rpc('hand_over', { request: randomUUID(), giver: V, receiver: O, things: [{ item: data, quantity: 1 }] })
    const before = await rows()
    expect(message(await undo(vera, made))).toBe('NOT_ENOUGH')
    expect(await rows()).toBe(before)
  })

  test('only for yourself, unless you manage stock', async () => {
    expect(message(await make(otto, [flower, bud, red], 1))).toBe('NOT_ALLOWED')
    expect((await make(admin, [flower, bud, red], 1)).error).toBeNull()
    expect((await visitor().rpc('assemble', { request: randomUUID(), holder: V, parts: [flower, bud, red], amount: 1 })).error).not.toBeNull()
  })
})

describe('printing', () => {
  type Job = { things: { item: string; quantity: number }[]; spools?: string[]; own?: boolean }
  const print = (who: Member, prints: Job[], holder = V, request: string = randomUUID()) =>
    who.client.rpc('log_prints', { request, holder, prints })
  const sizes = async () => {
    expect((await admin.client.from('part_sizes').update({ grams: 3.4, minutes: 20 }).eq('category_key', 'flowers').eq('type_key', 'clicker').select()).data).toHaveLength(1)
    await admin.client.from('part_sizes').update({ grams: 0.5 }).eq('category_key', 'buds').eq('type_key', 'clicker')
  }

  test('works before the grams are known, without touching filament', async () => {
    expect((await print(vera, [{ things: [{ item: flower, quantity: 5 }] }])).error).toBeNull()
    expect([await held(flower, V), await held(spool, V)]).toEqual([15, 100])
  })

  test('takes the filament off the spool', async () => {
    await sizes()
    const r = await print(vera, [{ things: [{ item: flower, quantity: 10 }, { item: bud, quantity: 7 }], spools: [spool] }])
    expect(r.error).toBeNull()
    expect([await held(flower, V), await held(bud, V), await held(spool, V)]).toEqual([20, 15, 62]) // 34 + 3.5, rounded
    await undo(vera, await last())
    expect([await held(flower, V), await held(bud, V), await held(spool, V)]).toEqual([10, 8, 100])
  })

  test('moves on to a second spool, across several colors', async () => {
    await sizes()
    const r = await print(vera, [
      { things: [{ item: flower, quantity: 25 }], spools: [spool] }, // 85 g
      { things: [{ item: bud, quantity: 100 }], spools: [spool, second] }, // 50 g: 15 then 35
    ])
    expect(r.error).toBeNull()
    expect([await held(spool, V), await held(second, V)]).toEqual([0, 465])
  })

  test('needs a spool they hold with enough on it, or their own filament', async () => {
    await sizes()
    const before = await rows()
    const things = [{ item: flower, quantity: 30 }] // 102 g
    expect(message(await print(vera, [{ things }]))).toBe('SPOOL_NEEDED')
    expect((await print(vera, [{ things, spools: [spool] }])).error).toMatchObject({ message: 'SPOOL_SHORT', details: '2' })
    expect(message(await print(vera, [{ things, spools: [spool, spool] }]))).toBe('SPOOL_SHORT')
    expect(message(await print(vera, [{ things, spools: [ottos] }]))).toBe('SPOOL_SHORT')
    expect(message(await print(vera, [{ things, spools: [red] }]))).toBe('BAD_MOVE')
    for (const item of [red, spool]) expect(message(await print(vera, [{ things: [{ item, quantity: 1 }], own: true }]))).toBe('BAD_MOVE')
    expect(message(await print(otto, [{ things, own: true }]))).toBe('NOT_ALLOWED')
    expect(await rows()).toBe(before)
    expect((await print(vera, [{ things, own: true }])).error).toBeNull()
    expect((await admin.client.from('history').select('note').order('id', { ascending: false }).limit(1)).data).toEqual([{ note: 'Own filament' }])
  })

  test('only admins set the grams', async () => {
    expect((await vera.client.from('part_sizes').update({ grams: 1 }).eq('category_key', 'buds').select()).data).toEqual([])
    expect((await vera.client.from('recipe_parts').insert({ type_key: 'spinner', category_key: 'switches' })).error).not.toBeNull()
  })
})

describe('weighing', () => {
  const weigh = (who: Member, item: string, holder: string, counted: number) => who.client.rpc('set_count', { item, holder, counted })

  test('keeps the gap, for admins and the person who weighed it', async () => {
    await weigh(vera, spool, V, 60)
    await weigh(vera, spool, V, 60)
    expect((await weigh(vera, spool, V, 75)).error).toBeNull() // estimates can be too high
    const all = [{ expected: 60, counted: 75, missing: -15 }, { expected: 60, counted: 60, missing: 0 }, { expected: 100, counted: 60, missing: 40 }]
    for (const who of [admin, vera]) {
      expect((await who.client.from('weigh_ins').select('expected, counted, missing').order('id', { ascending: false })).data).toEqual(all)
    }
    expect((await otto.client.from('weigh_ins').select('*')).data).toEqual([])
    await undo(vera, await last())
    expect((await admin.client.from('weigh_ins').select('id')).data).toHaveLength(2)
    expect((await admin.client.from('weighings').delete().gt('id', 0)).error).not.toBeNull()
  })

  test('other counts aren’t weighings', async () => {
    await weigh(admin, flower, V, 3)
    expect(await sql('select 1 from weighings')).toEqual([])
  })
})

describe('problems', () => {
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })
  const uid = async (who: Member) => (await who.client.auth.getUser()).data.user!.id
  const upload = async (who: Member) => {
    const path = `${await uid(who)}/${randomUUID()}.jpg`
    expect((await who.client.storage.from('proof').upload(path, jpeg, { contentType: 'image/jpeg' })).error).toBeNull()
    return path
  }
  const report = (who: Member, why: string, item: string, quantity: number, picture: string | null, holder = V) =>
    who.client.rpc('log_problem', { request: randomUUID(), holder, why, things: [{ item, quantity }], picture })

  test('takes wasted filament and broken parts out, with a photo', async () => {
    expect((await report(vera, 'print', spool, 40, await upload(vera))).error).toBeNull()
    expect((await report(vera, 'broken', red, 2, await upload(vera))).error).toBeNull()
    expect([await held(spool, V), await held(red, V)]).toEqual([60, 28])
    const { data } = await admin.client.from('history').select('to_name, batch, photo').order('id', { ascending: false }).limit(2)
    expect(data).toMatchObject([{ to_name: 'Lost or broken', batch: 'problem' }, { to_name: 'Failed or wasted', batch: 'problem' }])
    // Another volunteer sees that it happened, but not the photo.
    expect((await otto.client.from('history').select('photo').order('id', { ascending: false }).limit(1)).data).toEqual([{ photo: null }])
  })

  test('refuses a missing, reused or borrowed photo', async () => {
    const before = await rows()
    for (const p of [null, '', 'nope.jpg', `${await uid(vera)}/made-up.jpg`, await upload(otto)]) {
      expect(message(await report(vera, 'broken', red, 1, p))).toBe('PHOTO_NEEDED')
    }
    const photo = await upload(vera)
    expect(message(await report(vera, 'broken', red, 31, photo))).toBe('NOT_ENOUGH')
    expect(message(await report(vera, 'broken', spool, 1, photo))).toBe('BAD_MOVE')
    expect(message(await report(vera, 'print', red, 1, photo))).toBe('BAD_MOVE')
    expect(message(await report(vera, 'gift', red, 1, photo))).toBe('BAD_MOVE')
    expect(message(await report(otto, 'broken', red, 1, await upload(otto)))).toBe('NOT_ALLOWED')
    expect(await rows()).toBe(before)
    expect((await report(vera, 'broken', red, 1, photo)).error).toBeNull()
    expect((await report(vera, 'broken', red, 1, photo)).error).not.toBeNull()
  })

  test('photos are private', async () => {
    const photo = await upload(vera)
    const open = async (who: Member['client']) => (await who.storage.from('proof').download(photo)).error
    expect(await open(vera.client)).toBeNull()
    expect(await open(admin.client)).toBeNull()
    expect(await open(otto.client)).not.toBeNull()
    expect(await open(visitor())).not.toBeNull()
    expect((await otto.client.storage.from('proof').upload(`${await uid(vera)}/x.jpg`, jpeg)).error).not.toBeNull()
    expect((await vera.client.storage.from('proof').upload(photo, jpeg, { upsert: true, contentType: 'image/jpeg' })).error).not.toBeNull()
    await vera.client.storage.from('proof').remove([photo])
    expect(await open(vera.client)).toBeNull()
    const waiting = await member('Wade', null)
    expect((await waiting.client.storage.from('proof').upload(`${await uid(waiting)}/x.jpg`, jpeg, { contentType: 'image/jpeg' })).error).not.toBeNull()
    expect((await vera.client.storage.from('proof').upload(`${await uid(vera)}/x.txt`, new Blob(['x']), { contentType: 'text/plain' })).error).not.toBeNull()
  })
})

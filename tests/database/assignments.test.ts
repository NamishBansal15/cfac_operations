import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, test } from 'vitest'
import { API_URL, emptyDatabase, holderOf, member, server, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member, otto: Member
let V: string, O: string
let flower: string, bud: string, red: string
const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera, otto] = [await member('Ada', 'admin'), await member('Vera', 'volunteer'), await member('Otto', 'volunteer')]
  ;[V, O] = [await holderOf(vera), await holderOf(otto)]
  const add = async (details: object) => (await admin.client.rpc('add_item', { details, holder: V, amount: 20 })).data as string
  flower = await add({ category_key: 'flowers', type_key: 'clicker', name: 'Blue', color: 'Blue' })
  bud = await add({ category_key: 'buds', type_key: 'clicker', name: 'Yellow', color: 'Yellow' })
  red = await add({ category_key: 'switches', name: 'Red', color: 'Red' })
})

type Split = { person: string; quantity: number; due_on?: string }[]
const details = (more: object = {}) => ({ type: 'clicker', flower, bud, switch: red, quantity: 12, for_whom: 'Test School', ...more })
const create = (who: Member, split: Split, more: object = {}, request: string = randomUUID()) =>
  who.client.rpc('create_assignment', { request, details: details(more), split: split.map((s) => ({ due_on: soon, ...s })) })
const tasks = async (who = admin) => (await who.client.from('task_list').select('*').order('person_name')).data!
const work = (who: Member, task: string, amount: number, request: string = randomUUID()) => who.client.rpc('work_on_task', { request, task, amount })
const message = (r: { error: { message: string } | null }) => r.error?.message
const mail = () => sql<{ who: string | null; subject: string; body: string }>('select p.name who, subject, body from outbox o left join people p on p.id = o.person_id order by o.id')

describe('creating', () => {
  test('splits the work and queues an email for each person', async () => {
    const request = randomUUID()
    const split = [{ person: vera.id, quantity: 8 }, { person: otto.id, quantity: 4 }]
    expect(await create(admin, split, {}, request)).toMatchObject({ error: null, data: request })
    expect((await create(admin, split, {}, request)).error).toBeNull() // pressed twice
    expect(await tasks()).toMatchObject([
      { person_name: 'Otto', quantity: 4, done: 0, for_whom: 'Test School', flower: 'Blue', bud: 'Yellow', switch: 'Red', whole: 12, delivered: false },
      { person_name: 'Vera', quantity: 8 },
    ])
    const sent = await mail()
    expect(sent.map((m) => m.who)).toEqual(['Vera', 'Otto'])
    expect(sent[0]!.body).toContain('8 clickers for Test School (Blue flower, Yellow bud, Red switch)')
  })

  test('refuses what makes no sense, and saves none of it', async () => {
    const me = [{ person: vera.id, quantity: 12 }]
    const gone = await member('Gil', 'volunteer', false)
    for (const [split, more] of [
      [[{ person: vera.id, quantity: 11 }], {}], [[], {}], [[{ person: gone.id, quantity: 12 }], {}], [[{ person: vera.id, quantity: 12, due_on: '2020-01-01' }], {}],
      [me, { switch: null }], [me, { type: 'spinner' }], [me, { flower: bud }], [me, { for_whom: ' ' }], [me, { quantity: 0 }],
    ] as [Split, object][]) expect((await create(admin, split, more)).error).not.toBeNull()
    expect(await sql('select 1 from assignments')).toEqual([])
    expect(await mail()).toEqual([])
  })

  test('is for admins, and people see only their own', async () => {
    expect(message(await create(vera, [{ person: vera.id, quantity: 12 }]))).toBe('NOT_ALLOWED')
    expect((await create({ ...vera, client: visitor() }, [{ person: vera.id, quantity: 12 }])).error).not.toBeNull()
    await create(admin, [{ person: vera.id, quantity: 12 }])
    expect(await tasks(vera)).toHaveLength(1)
    expect(await tasks(otto)).toEqual([])
    expect((await otto.client.from('assignments').select('*')).data).toEqual([])
    const [t] = await tasks()
    expect(message(await vera.client.rpc('change_task', { task: t.id, take_off: true }))).toBe('NOT_ALLOWED')
    expect(message(await vera.client.rpc('cancel_assignment', { assignment: t.assignment_id }))).toBe('NOT_ALLOWED')
    expect(message(await otto.client.rpc('decline_task', { task: t.id }))).toBe('NOT_ALLOWED')
    expect(message(await work(otto, t.id, 1))).toBe('NOT_ALLOWED')
    for (const table of ['tasks', 'assignments', 'task_work', 'outbox', 'deliveries']) {
      expect((await vera.client.from(table).insert({ id: randomUUID() })).error).not.toBeNull()
    }
    expect((await admin.client.from('outbox').select('*')).error).not.toBeNull()
  })
})

describe('doing the work', () => {
  const start = async () => {
    await create(admin, [{ person: vera.id, quantity: 12 }])
    await sql('delete from outbox')
    return (await tasks())[0]!
  }

  test('assembling moves the parts and counts, and finishing tells the team and the creator', async () => {
    const t = await start()
    const request = randomUUID()
    expect((await work(vera, t.id, 5, request)).error).toBeNull()
    expect((await work(vera, t.id, 5, request)).error).toBeNull()
    expect((await tasks())[0]).toMatchObject({ done: 5 })
    expect((await sql('select quantity::int from holdings where item_id = $1', [bud]))[0]).toEqual({ quantity: 15 })
    expect(await mail()).toEqual([])
    expect(message(await work(vera, t.id, 8))).toBe('TOO_MANY')
    await work(vera, t.id, 7)
    const sent = await mail()
    expect(sent.map((m) => m.who)).toEqual([null, 'Ada'])
    expect(sent[0]!.body).toContain('ready to deliver')
  })

  test('undoing takes the progress back', async () => {
    const t = await start()
    const request = randomUUID()
    await work(vera, t.id, 5, request)
    expect(message(await otto.client.rpc('undo_work', { work: request }))).toBe('NOT_ALLOWED')
    expect((await vera.client.rpc('undo_work', { work: request })).error).toBeNull()
    expect((await tasks())[0]).toMatchObject({ done: 0 })
    expect((await sql('select quantity::int from holdings where item_id = $1', [bud]))[0]).toEqual({ quantity: 20 })
  })

  test('finished ones they already had count once', async () => {
    const t = await start()
    await vera.client.rpc('assemble', { request: randomUUID(), holder: V, parts: [flower, bud, red], amount: 6 })
    const use = (task: string, amount: number, request: string = randomUUID()) => vera.client.rpc('use_finished', { request, task, amount })
    expect(message(await use(t.id, 7))).toBe('NOT_ENOUGH')
    const request = randomUUID()
    expect((await use(t.id, 4, request)).error).toBeNull()
    await create(admin, [{ person: vera.id, quantity: 12 }], { for_whom: 'Another' })
    const other = (await tasks()).find((x) => x.for_whom === 'Another')!
    expect(message(await use(other.id, 3))).toBe('NOT_ENOUGH') // only 2 aren't spoken for
    expect((await use(other.id, 2)).error).toBeNull()
    await vera.client.rpc('undo_work', { work: request })
    expect((await tasks()).find((x) => x.id === t.id)!.done).toBe(0)
  })

  test('declining frees it up for someone else, but never more than is needed', async () => {
    const t = await start()
    await work(vera, t.id, 5)
    expect((await vera.client.rpc('decline_task', { task: t.id, why: 'Exams' })).error).toBeNull()
    expect((await mail()).map((m) => m.body)[0]).toContain('7 clickers')
    expect(message(await work(vera, t.id, 1))).toBe('TASK_CLOSED')
    const give = (quantity: number) => admin.client.rpc('add_tasks', { assignment: t.assignment_id, split: [{ person: otto.id, quantity, due_on: soon }] })
    expect(message(await give(8))).toBe('BAD_TASKS')
    expect((await give(7)).error).toBeNull()
    expect(message(await give(1))).toBe('BAD_TASKS')
  })

  test('two devices can’t log more than the task needs', async () => {
    const t = await start()
    await Promise.all([1, 2, 3].map(() => work(vera, t.id, 6)))
    expect((await tasks())[0]).toMatchObject({ done: 12 })
  })
})

test('delivering records who it went to, from several people at once', async () => {
  await create(admin, [{ person: vera.id, quantity: 12 }])
  const [t] = await tasks()
  await work(vera, t.id, 12)
  const item = (await sql<{ id: string }>("select id from items where category_key = 'finished'"))[0]!.id
  await vera.client.rpc('hand_over', { request: randomUUID(), giver: V, receiver: O, things: [{ item, quantity: 5 }] })
  const deliver = (who: Member, things: object[], request: string = randomUUID()) => who.client.rpc('deliver', {
    request, how: 'donated', whom: 'Test School', day: new Date().toISOString().slice(0, 10), assignment: t.assignment_id, things })
  const both = [{ holder: V, item, quantity: 7 }, { holder: O, item, quantity: 5 }]
  expect(message(await deliver(vera, both))).toBe('NOT_ALLOWED')
  expect(message(await deliver(admin, [{ holder: V, item, quantity: 8 }]))).toBe('NOT_ENOUGH')
  expect(message(await deliver(admin, [{ holder: V, item: bud, quantity: 1 }]))).toBe('BAD_MOVE')
  const request = randomUUID()
  expect(await deliver(admin, both, request)).toMatchObject({ error: null, data: 2 })
  expect((await deliver(admin, both, request)).data).toBe(0)
  expect((await tasks())[0]).toMatchObject({ delivered: true })
  expect(message(await deliver(admin, both))).toBe('BAD_MOVE')
  const [m] = await sql<{ id: string }>('select max(id) id from movements')
  await admin.client.rpc('reverse_movement', { movement: m!.id })
  expect((await tasks())[0]).toMatchObject({ delivered: false })
  expect(await sql('select 1 from holdings where item_id = $1', [item])).toHaveLength(2)
})

test('emails can only be read by the server, once each', async () => {
  await create(admin, [{ person: vera.id, quantity: 12 }])
  for (const who of [visitor(), vera.client, admin.client]) expect((await who.rpc('claim_emails')).error).not.toBeNull()
  const claimed = await Promise.all([server.rpc('claim_emails'), server.rpc('claim_emails')])
  expect(claimed.flatMap((r) => r.data)).toMatchObject([{ address: vera.email, subject: 'New assignment: 12 clickers' }])
  expect((await vera.client.rpc('emails_stuck')).data).toBeNull()

  const call = await vera.client.functions.invoke('send-emails')
  expect(call).toMatchObject({ error: null, data: { ready: false } }) // not set up here
  expect((await fetch(`${API_URL}/functions/v1/send-emails`, { method: 'POST' })).status).toBe(401)
  const waiting = await member('Wade', null)
  expect((await waiting.client.functions.invoke('send-emails')).error).not.toBeNull()
})

test('only admins change settings and printers', async () => {
  expect((await vera.client.from('settings').update({ value: 9 }).eq('key', 'buffer_days').select()).data).toEqual([])
  expect((await vera.client.from('printers').insert({ name: 'X' })).error).not.toBeNull()
  const { error } = await admin.client.from('printers').insert({ name: 'Test printer' })
  expect(error).toBeNull()
  const [p] = await sql<{ id: string }>('select id from printers')
  expect((await vera.client.from('person_printers').insert({ person_id: vera.id, printer_id: p!.id })).error).not.toBeNull()
  expect((await admin.client.from('person_printers').insert({ person_id: vera.id, printer_id: p!.id })).error).toBeNull()
  expect((await admin.client.from('people').update({ print_hours: 6 }).eq('id', vera.id).select('id')).data).toHaveLength(1)
})

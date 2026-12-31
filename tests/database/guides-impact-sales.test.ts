import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, test } from 'vitest'
import { emptyDatabase, holderOf, member, sql, visitor, type Member } from './helpers.ts'

let admin: Member, vera: Member, otto: Member
let V: string, parts: string[], spinner: string[]
const day = new Date().toISOString().slice(0, 10)
const message = (r: { error: { message: string } | null }) => r.error?.message

beforeEach(async () => {
  await emptyDatabase()
  ;[admin, vera, otto] = [await member('Ada', 'admin'), await member('Vera', 'volunteer'), await member('Otto', 'volunteer')]
  V = await holderOf(vera)
  const add = async (category_key: string, type_key: string | null, color: string) =>
    (await admin.client.rpc('add_item', { details: { category_key, type_key, name: color, color }, holder: V, amount: 20 })).data as string
  parts = [await add('flowers', 'clicker', 'Blue'), await add('buds', 'clicker', 'Yellow'), await add('switches', null, 'Red')]
  spinner = [await add('flowers', 'spinner', 'Blue'), await add('buds', 'spinner', 'Yellow')]
})
const assemble = (who: Member, list: string[], amount: number, request: string = randomUUID()) =>
  who.client.rpc('assemble', { request, holder: V, parts: list, amount })
const photo = async (who: Member) => {
  const path = `${(await who.client.auth.getUser()).data.user!.id}/${randomUUID()}.jpg`
  const { error } = await who.client.storage.from('proof').upload(path, new Blob(['x'], { type: 'image/jpeg' }), { contentType: 'image/jpeg' })
  expect(error).toBeNull()
  return path
}

describe('the course', () => {
  test('quiz, photo, approval, and only then clickers when it’s required', async () => {
    await admin.client.from('quiz_questions').insert([{ question: 'One?', choices: ['a', 'b'], answer: 2 }, { question: 'Two?', choices: ['a', 'b'], answer: 1 }])
    const qs = (await vera.client.from('quiz_questions').select('id, question, choices').order('question')).data!
    expect((await vera.client.from('quiz_questions').select('answer')).error).not.toBeNull()
    expect((await vera.client.rpc('quiz_answers')).data).toEqual([])
    expect((await admin.client.rpc('quiz_answers')).data).toHaveLength(2)

    await admin.client.from('settings').update({ value: 1 }).eq('key', 'course_required')
    expect(message(await assemble(vera, parts, 1))).toBe('COURSE_FIRST')
    expect((await assemble(vera, spinner, 1)).error).toBeNull()
    expect((await assemble(admin, parts, 1)).error).toBeNull()

    const path = await photo(vera)
    expect(message(await vera.client.rpc('send_first_clicker', { picture: path }))).toBe('QUIZ_FIRST')
    expect((await vera.client.rpc('take_quiz', { answers: { [qs[0]!.id]: 1, [qs[1]!.id]: 1 } })).data).toEqual([qs[0]!.id])
    expect(message(await vera.client.rpc('send_first_clicker', { picture: path }))).toBe('QUIZ_FIRST')
    expect((await vera.client.rpc('take_quiz', { answers: { [qs[0]!.id]: 2, [qs[1]!.id]: 1 } })).data).toEqual([])
    expect(message(await vera.client.rpc('send_first_clicker', { picture: await photo(otto) }))).toBe('PHOTO_NEEDED')
    expect((await vera.client.rpc('send_first_clicker', { picture: path })).error).toBeNull()

    const review = (who: Member, good: boolean) => who.client.rpc('review_first_clicker', { person: vera.id, good, words: 'ok' })
    expect(message(await review(vera, true))).toBe('NOT_ALLOWED')
    expect((await otto.client.from('course_progress').select('*')).data).toEqual([])
    await review(admin, false)
    expect(message(await assemble(vera, parts, 1))).toBe('COURSE_FIRST')
    await vera.client.rpc('send_first_clicker', { picture: await photo(vera) })
    expect((await review(admin, true)).error).toBeNull()
    expect((await assemble(vera, parts, 1)).error).toBeNull()
  })

  test('only admins write guides and print files, and members can download', async () => {
    expect((await vera.client.from('course_steps').insert({ title: 'X' })).error).not.toBeNull()
    expect((await vera.client.from('course_progress').insert({ person_id: vera.id, status: 'approved' })).error).not.toBeNull()
    expect((await admin.client.from('course_steps').insert({ title: 'X', video: 'javascript:alert(1)' })).error).not.toBeNull()
    expect((await admin.client.from('course_steps').insert({ title: 'X', video: 'https://example.com/v' })).error).toBeNull()
    const path = `${randomUUID()}/test.3mf`
    const put = (who: Member) => who.client.storage.from('prints').upload(path, new Blob(['data']))
    expect((await put(vera)).error).not.toBeNull()
    expect((await put(admin)).error).toBeNull()
    const printer = (await admin.client.from('printers').insert({ name: 'P' }).select('id').single()).data!.id
    expect((await admin.client.from('print_files').insert({ name: 'F', printer_id: printer, path })).error).toBeNull()
    expect((await vera.client.from('print_files').select('name')).data).toEqual([{ name: 'F' }])
    expect((await vera.client.storage.from('prints').download(path)).error).toBeNull()
    expect((await visitor().storage.from('prints').download(path)).error).not.toBeNull()
  })
})

describe('hours and impact', () => {
  test('assembling adds time, undoing removes it, and only approved time counts', async () => {
    const request = randomUUID()
    await assemble(vera, parts, 6, request)
    const extra = randomUUID()
    const log = () => vera.client.rpc('log_hours', { request: extra, day, minutes: 90, what: 'Event' })
    await log()
    expect((await log()).error).toBeNull()
    const list = async (who: Member) => (await who.client.from('hour_list').select('*').order('minutes')).data!
    expect(await list(vera)).toMatchObject([{ minutes: 30, automatic: true, status: 'waiting' }, { minutes: 90, automatic: false }])
    expect(await list(otto)).toEqual([])
    const total = async () => (await otto.client.rpc('impact')).data.minutes
    expect(await total()).toBe(0)
    expect(message(await vera.client.rpc('review_hours', { ids: [extra], good: true }))).toBe('NOT_ALLOWED')
    expect((await admin.client.rpc('review_hours', { ids: [extra, request], good: true })).data).toBe(2)
    expect(await total()).toBe(120)
    await vera.client.rpc('undo_work', { work: request })
    const [m] = await sql<{ id: string }>('select min(id) id from movements where request_id = $1', [request])
    await vera.client.rpc('reverse_movement', { movement: m!.id })
    expect(await total()).toBe(90)
  })

  test('totals follow donations and their undo, and strangers see nothing', async () => {
    const item = (await assemble(vera, parts, 6)).data
    const request = randomUUID()
    await admin.client.rpc('deliver', { request, how: 'donated', whom: 'Test School', day, things: [{ holder: V, item, quantity: 5 }] })
    await admin.client.from('settings').update({ value: 100 }).eq('key', 'before_donated')
    const seen = (await vera.client.rpc('impact')).data
    expect(seen).toMatchObject({ made: 6, donated: 105, places: 1 })
    expect(seen.months).toHaveLength(12)
    expect(seen.months.at(-1).donated).toBe(5)
    expect((await vera.client.from('delivery_list').select('*')).data).toEqual([])
    const [m] = await sql<{ id: string }>('select min(id) id from movements where request_id = $1', [request])
    await admin.client.rpc('reverse_movement', { movement: m!.id })
    expect((await vera.client.rpc('impact')).data).toMatchObject({ made: 6, donated: 100, places: 0 })
    expect((await visitor().rpc('impact')).error).not.toBeNull()
    expect((await (await member('Wade', null)).client.rpc('impact')).data).toBeNull()
  })
})

test('sales take stock and money together, and only admins see them', async () => {
  const item = (await assemble(vera, parts, 6)).data
  const sell = (who: Member, quantity: number, request: string = randomUUID(), cents = 1500) =>
    who.client.rpc('sell', { request, event: 'Fair', paid_by: 'cash', cents, day, holder: V, things: quantity ? [{ item, quantity }] : [] })
  const list = async (who: Member) => (await who.client.from('sale_list').select('*')).data!
  const held = async () => (await sql('select quantity::int q from holdings where item_id = $1', [item]))[0]?.q
  expect(message(await sell(vera, 1))).toBe('NOT_ALLOWED')
  expect(message(await sell(admin, 7))).toBe('NOT_ENOUGH')
  expect(await list(admin)).toEqual([])
  const request = randomUUID()
  expect((await sell(admin, 3, request)).data).toBe(3)
  expect((await sell(admin, 3, request)).data).toBe(0)
  expect(await list(admin)).toMatchObject([{ cents: 1500, quantity: 3, event: 'Fair' }])
  expect(await list(vera)).toEqual([])
  expect((await vera.client.from('sales').select('*')).data).toEqual([])
  expect((await vera.client.from('batches').select('*').eq('kind', 'sold')).data).toEqual([])
  expect(message(await vera.client.rpc('undo_sale', { sale: request }))).toBe('NOT_ALLOWED')
  expect((await admin.client.rpc('undo_sale', { sale: request })).error).toBeNull()
  expect(await list(admin)).toEqual([])
  expect(await held()).toBe(6)
  const money = randomUUID()
  expect(message(await sell(admin, 0, money, 0))).toBe('BAD_MOVE')
  expect((await sell(admin, 0, money)).error).toBeNull()
  expect(await list(admin)).toMatchObject([{ quantity: 0, cents: 1500 }])
  expect((await admin.client.rpc('undo_sale', { sale: money })).error).toBeNull()
  expect(await list(admin)).toEqual([])
})

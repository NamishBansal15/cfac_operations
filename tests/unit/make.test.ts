import { expect, test } from 'vitest'
import { canMake, printJobs, shortages } from '../../src/lib/make.ts'
import type { Holder } from '../../src/lib/supabase.ts'

const sizes = [
  { category_key: 'flowers', type_key: 'clicker', grams: 3.4, minutes: 20 },
  { category_key: 'buds', type_key: 'clicker', grams: 0.5, minutes: null },
  { category_key: 'flowers', type_key: 'spinner', grams: null, minutes: null },
]
const part = (id: string, color: string, category_key: string, type_key: string, quantity: number) =>
  ({ row: { id, color, name: color, category_key, type_key }, quantity })

test('groups prints by color and adds up the grams', () => {
  expect(printJobs([part('a', 'Blue', 'flowers', 'clicker', 10), part('b', 'Yellow', 'buds', 'clicker', 1), part('c', 'Blue', 'buds', 'clicker', 7)], sizes))
    .toMatchObject([{ key: 'blue', grams: 38, things: [{ item: 'a', quantity: 10 }, { item: 'c', quantity: 7 }] }, { key: 'yellow', grams: 1 }])
  expect(printJobs([part('a', 'Pink', 'flowers', 'spinner', 5)], sizes)[0]!.grams).toBeNull()
})

test('uses spools in order, and shares one between colors', () => {
  const jobs = printJobs([part('a', 'Blue', 'flowers', 'clicker', 10), part('b', 'Yellow', 'flowers', 'clicker', 10)], sizes) // 34 g each
  expect(shortages(jobs, { blue: ['x'], yellow: ['x'] }, { x: 50 })).toEqual({ blue: 0, yellow: 18 })
  expect(shortages(jobs, { blue: ['x'], yellow: ['x', 'y'] }, { x: 50, y: 18 })).toEqual({ blue: 0, yellow: 0 })
  expect(shortages(jobs, { blue: [] }, {})).toEqual({ blue: 34, yellow: 34 })
})

test('works out how many can be made, together and right now', () => {
  const recipe = [['clicker', 'flowers'], ['clicker', 'buds'], ['clicker', 'switches'], ['spinner', 'flowers'], ['spinner', 'buds']]
    .map(([type_key, category_key]) => ({ type_key: type_key!, category_key: category_key!, quantity: 1 }))
  const row = (category_key: string, type_key: string | null, held: Record<string, number>) =>
    ({ category_key, type_key, held: Object.entries(held).map(([id, quantity]) => ({ holder: { id } as Holder, quantity })) })
  const rows = [
    row('flowers', 'clicker', { ana: 10 }), row('flowers', 'clicker', { ben: 6 }), row('buds', 'clicker', { ana: 4, ben: 5 }),
    row('switches', null, { ana: 100 }), row('flowers', 'spinner', { ben: 3 }),
  ]
  expect(canMake(rows, recipe)).toMatchObject([
    { type: 'clicker', count: 9, now: 4, shortest: 'buds' },
    { type: 'spinner', count: 0, now: 0, shortest: 'buds' },
  ])
})

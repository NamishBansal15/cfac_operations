import { expect, test } from 'vitest'
import { matches, startOfDay, type Filterable } from '../../src/lib/filter.ts'

const item = (x: Partial<Filterable>): Filterable =>
  ({ category_key: 'flowers', type_key: 'spinner', theme: '', color: 'Red', low: false, held: [], words: '', ...x })
const has = (x: Partial<Filterable>, query: string) => matches(item(x), new URLSearchParams(query))

test('filters combine, and all must match', () => {
  const x = { theme: 'Winter', low: true, held: [{ holder: { id: 'a', name: 'Maya' } }] }
  expect(has(x, '')).toBe(true)
  expect(has(x, 'type=spinner&theme=Winter&color=Red&who=a&low=1&category=flowers')).toBe(true)
  for (const wrong of ['type=clicker', 'theme=Fall', 'color=Blue', 'who=b', 'category=buds']) {
    expect(has(x, 'low=1&' + wrong)).toBe(false)
  }
})

test('clicker only includes switches', () => {
  const x = { type_key: null, category_key: 'switches' }
  expect(has(x, 'type=clicker')).toBe(true)
  expect(has(x, 'type=spinner')).toBe(false)
  expect(has({ ...x, category_key: 'filament' }, 'type=clicker')).toBe(false)
})

test('regular means a part with no theme, not a switch or filament', () => {
  expect(has({}, 'theme=regular')).toBe(true)
  expect(has({ theme: 'Fall' }, 'theme=regular')).toBe(false)
  expect(has({ type_key: null }, 'theme=regular')).toBe(false)
})

test('search finds every word in any order', () => {
  const words = 'Winter Red spinner flowers Maya'
  expect(has({ words }, 'q=maya+red')).toBe(true)
  expect(has({ words }, 'q=red+clicker')).toBe(false)
})

test('a day starts at local midnight', () => {
  expect(startOfDay('2026-12-31', 1)).toBe(new Date(2027, 0, 1).toISOString())
  expect(startOfDay('soon')).toBeNull()
})

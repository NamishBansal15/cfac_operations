import { expect, test } from 'vitest'
import { addDays, plan, type Facts } from '../../src/lib/assign.ts'

const held = (counts: Record<string, number>) => Object.entries(counts).map(([person_id, quantity]) => ({ quantity, holder: { person_id } }))
const part = (id: string, category_key: string, color: string, counts: Record<string, number>) =>
  ({ id, category_key, type_key: category_key === 'switches' ? null : 'clicker', name: color, color, held: held(counts) })
const facts = (more: Partial<Facts> = {}): Facts => ({
  parts: [part('f', 'flowers', 'Blue', { ana: 20, ben: 6 }), part('b', 'buds', 'Yellow', { ana: 20, ben: 9 }), part('s', 'switches', 'Red', { ana: 20, ben: 50 })],
  printed: (c) => c !== 'switches', spools: [], sizes: [{ category_key: 'flowers', type_key: 'clicker', grams: 3, minutes: 60 }, { category_key: 'buds', type_key: 'clicker', grams: 1, minutes: 10 }],
  helpers: [{ id: 'ana', name: 'Ana', print_hours: null, printer: false }, { id: 'ben', name: 'Ben', print_hours: 5, printer: true }],
  open: [], settings: { buffer_days: 2, print_hours: 4, assembly_minutes: 5, assembly_hours: 1 }, today: '2027-01-30', ...more,
})

test('days roll over months', () => expect(addDays('2027-01-30', 3)).toBe('2027-02-02'))

test('one person gets it all when they can', () => {
  expect(plan(facts(), 12)).toEqual({ left: 0, short: [], guess: false, shares: [
    { person: 'ana', quantity: 12, due_on: '2027-02-02', print_minutes: 0, hand_minutes: 60, why: 'Has all the parts' }] })
})

test('splits between as few people as possible, and says what’s short', () => {
  expect(plan(facts(), 24).shares.map((s) => [s.person, s.quantity])).toEqual([['ana', 20], ['ben', 4]])
  const big = plan(facts(), 40)
  expect(big.shares.map((s) => s.quantity)).toEqual([20, 6])
  expect(big).toMatchObject({ left: 14, short: ['14 more Blue flowers', '11 more Yellow buds'] })
})

test('parts already promised to another task don’t count', () => {
  const open = [{ person_id: 'ana', left: 15, quantity: 15, print_minutes: 0, hand_minutes: 75, parts: ['f', 'b', 's'] }]
  expect(plan(facts({ open }), 6).shares).toMatchObject([{ person: 'ben', quantity: 6 }])
})

test('printing needs a printer and enough filament, and takes time', () => {
  const spools = [{ color: 'blue', held: held({ ben: 30 }) }, { color: 'Yellow', held: held({ ben: 500 }) }]
  const only = facts({ spools, helpers: [facts().helpers[1]!] })
  // 6 flowers in hand, and 30 g is enough for 10 more.
  expect(plan(only, 40)).toMatchObject({ left: 24, shares: [{ quantity: 16, print_minutes: 10 * 60 + 7 * 10, hand_minutes: 80, due_on: '2027-02-06' }] })
  expect(plan({ ...only, helpers: [{ ...only.helpers[0]!, printer: false }] }, 40).shares[0]!.quantity).toBe(6)
})

test('a date can change who does it, and an impossible one still gets a plan', () => {
  const spools = [{ color: 'Blue', held: held({ ben: 900 }) }, { color: 'Yellow', held: held({ ben: 900 }) }]
  const rush = facts({ spools, needed: '2027-02-03' })
  expect(plan(rush, 26).shares.length).toBe(2)
  expect(plan({ ...rush, needed: '2027-01-31' }, 26)).toMatchObject({ left: 0 })
})

test('says when print times are missing', () => expect(plan(facts({ sizes: [] }), 5).guess).toBe(true))

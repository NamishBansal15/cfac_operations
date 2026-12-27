import { expect, test } from 'vitest'
import { amount, friendlyError, splitList, stockError, toCsv } from '../../src/lib/text.ts'

test('splits a typed list, dropping blanks and repeats', () => {
  expect(splitList(' 3D printer, car,, car ')).toEqual(['3D printer', 'car'])
  expect(splitList('')).toEqual([])
})

test('explains errors without technical detail', () => {
  expect(friendlyError(null)).toBe('')
  expect(friendlyError({ message: 'LAST_ADMIN' })).toMatch(/only admin/)
  expect(friendlyError({ message: 'relation "people" broke' })).not.toMatch(/relation/)
})

test('says how many someone really has', () => {
  expect(friendlyError({ message: 'NOT_ENOUGH', code: 'P0001', details: '1200' })).toBe('They only have 1,200.')
  expect(friendlyError({ message: 'NOT_ENOUGH', code: 'P0001', details: '0' })).toMatch(/don’t have any/)
})

test('warns that a dropped connection may still have saved', () => {
  expect(stockError({ message: 'TypeError: Failed to fetch', code: '' })).toMatch(/Check the history/)
  expect(stockError({ message: 'NOT_ALLOWED', code: '42501' })).toBe('Only an admin can do that.')
  expect(stockError(null)).toBe('')
})

test('shows grams and pieces', () => {
  expect([amount(1250, 'grams'), amount(40, 'pieces')]).toEqual(['1,250 g', '40'])
})

test('makes a spreadsheet that can’t run formulas', () => {
  expect(toCsv([['Item', 'Count'], ['Red, "Winter"', 6], ['=1+1', -2]])).toBe(
    '\ufeffItem,Count\r\n"Red, ""Winter""",6\r\n\'=1+1,-2')
})

import { expect, test } from 'vitest'
import { friendlyError, splitList } from '../../src/lib/text.ts'

test('splits a typed list, dropping blanks and repeats', () => {
  expect(splitList(' 3D printer, car,, car ')).toEqual(['3D printer', 'car'])
  expect(splitList('')).toEqual([])
})

test('explains errors without technical detail', () => {
  expect(friendlyError(null)).toBe('')
  expect(friendlyError({ message: 'LAST_ADMIN' })).toMatch(/only admin/)
  expect(friendlyError({ message: 'relation "people" broke' })).not.toMatch(/relation/)
})

import { expect, test } from 'vitest'
import { parseHash } from '../../src/lib/route.ts'

test('reads the page and its details from the address', () => {
  expect(parseHash('').path).toBe('/')
  expect(parseHash('#/people').path).toBe('/people')
  expect(parseHash('#/people/').path).toBe('/people')
  expect(parseHash('#/people?x=1').path).toBe('/people')
  expect(parseHash('#/history?item=7').params.get('item')).toBe('7')
  expect(parseHash('#/history').params.get('item')).toBeNull()
})

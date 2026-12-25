import { expect, test } from 'vitest'
import { parseHash } from '../../src/lib/route.ts'

test('reads the page and its details from the address', () => {
  expect(parseHash('').path).toBe('/')
  expect(parseHash('#/people').path).toBe('/people')
  expect(parseHash('#/people/').path).toBe('/people')
  const link = parseHash('#/welcome?token_hash=abc123&type=invite')
  expect(link.path).toBe('/welcome')
  expect(Object.fromEntries(link.query)).toEqual({ token_hash: 'abc123', type: 'invite' })
})

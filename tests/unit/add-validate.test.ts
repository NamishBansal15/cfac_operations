import { expect, test } from 'vitest'
import { parseRequest } from '../../supabase/functions/add-person/validate.ts'

const good = { name: ' Leo ', email: ' Leo@Example.com ', role_key: 'volunteer', skills: ['Assembly', ' Assembly', ''] }

test('tidies a good request', () => {
  expect(parseRequest(good)).toEqual({
    kind: 'new',
    person: { name: 'Leo', email: 'leo@example.com', role_key: 'volunteer', skills: ['Assembly'], equipment: [] },
  })
})

test('ignores extra fields, so a request cannot set anything else', () => {
  const r = parseRequest({ ...good, active: false, user_id: 'x', id: 'y' })
  expect(r.kind === 'new' && Object.keys(r.person).sort()).toEqual(['email', 'equipment', 'name', 'role_key', 'skills'])
})

test.each([
  null, 'text', {}, { ...good, name: ' ' }, { ...good, name: 'x'.repeat(81) }, { ...good, email: 'leo' },
  { ...good, role_key: undefined }, { ...good, skills: 'Assembly' }, { ...good, skills: [5] }, { change_email_of: 'not-an-id', email: 'leo@example.com' },
  { change_email_of: '11111111-1111-4111-8111-111111111111', email: 'leo' },
])('rejects %j', (body) => {
  expect(() => parseRequest(body)).toThrow()
})

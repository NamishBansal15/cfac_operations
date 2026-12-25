import { expect, test } from 'vitest'
import { parseInvite } from '../../supabase/functions/invite-person/validate.ts'

const good = { name: ' Leo ', email: ' Leo@Example.com ', role_key: 'volunteer', skills: ['Assembly', ' Assembly', ''] }

test('tidies a good invitation', () => {
  expect(parseInvite(good)).toEqual({
    kind: 'new',
    person: { name: 'Leo', email: 'leo@example.com', role_key: 'volunteer', skills: ['Assembly'], equipment: [] },
  })
})

test('ignores extra fields, so a request cannot set anything else', () => {
  const r = parseInvite({ ...good, active: false, user_id: 'x', id: 'y' })
  expect(r.kind === 'new' && Object.keys(r.person).sort()).toEqual(['email', 'equipment', 'name', 'role_key', 'skills'])
})

test.each([
  null, 'text', {}, { ...good, name: ' ' }, { ...good, name: 'x'.repeat(81) }, { ...good, email: 'leo' },
  { ...good, role_key: undefined }, { ...good, skills: 'Assembly' }, { ...good, skills: [5] }, { resend_to: 'not-an-id' },
])('rejects %j', (body) => {
  expect(() => parseInvite(body)).toThrow()
})

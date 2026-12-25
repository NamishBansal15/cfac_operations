import { expect, test } from 'vitest'
import { readSignInProblem } from '../../src/lib/sign-in-problem.ts'

test('explains why Google sign-in failed', () => {
  expect(readSignInProblem('', '#/people')).toBe('')
  expect(readSignInProblem('?code=abc', '')).toBe('')
  expect(readSignInProblem('?error=access_denied&error_code=signup_disabled', '')).toMatch(/hasn’t been added/)
  expect(readSignInProblem('', '#error=access_denied&error_code=signup_disabled')).toMatch(/hasn’t been added/)
  expect(readSignInProblem('?error=access_denied', '')).toMatch(/cancelled/)
  expect(readSignInProblem('?error=server_error', '')).toMatch(/Try again/)
})

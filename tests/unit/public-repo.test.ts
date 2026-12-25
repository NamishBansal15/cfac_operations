import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// The repository is public, so this stops a deploy if a real email or secret key slips in.
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && f !== 'package-lock.json' && !/\.(woff2|svg|png)$|OFL-.*\.txt$/.test(f) && existsSync(f))

test('contains no real email addresses', () => {
  const found = files.flatMap((f) =>
    (readFileSync(f, 'utf8').match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [])
      .filter((e) => !/@example\.com$/i.test(e) && !/^[\w-]*@\d/.test(e))
      .map((e) => `${f}: ${e}`),
  )
  expect(found).toEqual([])
})

test('contains no secret keys', () => {
  const secret = /sb_secret_[\w-]{10,}|sbp_[a-f0-9]{20,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY/
  expect(files.filter((f) => secret.test(readFileSync(f, 'utf8')))).toEqual([])
})

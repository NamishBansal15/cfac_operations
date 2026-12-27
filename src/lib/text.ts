/** "3D printer,  car, " becomes ["3D printer", "car"]. */
export const splitList = (text: string): string[] => [
  ...new Set(text.split(',').map((part) => part.trim()).filter(Boolean)),
]

/** Turns a database or login error into words a person can act on. */
export function friendlyError(error: { message?: string; code?: string; details?: string | null } | null): string {
  if (!error) return ''
  if (error.message === 'LAST_ADMIN') {
    return 'This is the only admin who has signed in. Make someone else an admin first, and have them sign in.'
  }
  switch (error.message) {
    case 'NOT_ENOUGH':
      return Number(error.details) > 0
        ? `They only have ${Number(error.details).toLocaleString('en-US')}.`
        : 'They don’t have any of that right now.'
    case 'NOT_ALLOWED': return 'Only an admin can do that.'
    case 'STILL_IN_STOCK': return 'Someone still has this. Its count has to be zero first.'
  }
  switch (error.code) {
    case '23505': return 'That’s already on the list.'
    case 'invalid_credentials': return 'That email and password don’t match.'
    case 'user_already_exists':
    case 'email_exists': return 'That email already has an account. Sign in instead.'
    case 'email_address_invalid':
    case 'validation_failed': return 'Enter a valid email address.'
    case 'weak_password': return 'Choose a longer password, at least 10 characters.'
    case 'same_password': return 'Choose a password that’s different from your current one.'
    case 'over_request_rate_limit': return 'Too many tries. Wait a little while, then try again.'
  }
  return 'Something went wrong. Check your connection and try again.'
}

/** Like friendlyError, but if the connection dropped, warns that the change may have been saved. */
export const stockError = (error: { message?: string; code?: string; details?: string | null } | null): string =>
  error && !error.code ? 'The connection dropped, so this may or may not have saved. Check the history before trying again.' : friendlyError(error)

export const amount = (n: number, unit: string) => n.toLocaleString('en-US') + (unit === 'grams' ? ' g' : '')

/** Makes a spreadsheet file. Excel reads the first character to tell that it's UTF-8. */
export const toCsv = (rows: (string | number)[][]) =>
  '\ufeff' + rows.map((row) => row.map((cell) => {
    // A cell starting with = + - or @ would run as a formula, so a quote mark keeps it as text.
    const text = typeof cell === 'string' && /^[=+\-@\t\r]/.test(cell) ? "'" + cell : String(cell)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }).join(',')).join('\r\n')

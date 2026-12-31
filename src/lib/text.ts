/** "3D printer,  car, " becomes ["3D printer", "car"]. */
export const splitList = (text: string): string[] => [
  ...new Set(text.split(',').map((part) => part.trim()).filter(Boolean)),
]

/** Turns a database or login error into words a person can act on. */
export function friendlyError(error: { message?: string; code?: string; details?: string | null; hint?: string | null } | null): string {
  if (!error) return ''
  if (error.message === 'LAST_ADMIN') {
    return 'This is the only admin who has signed in. Make someone else an admin first, and have them sign in.'
  }
  switch (error.message) {
    case 'NOT_ENOUGH':
      // A hand-over has several items, so the database says which one ran short.
      if (error.hint) return `There are only ${Number(error.details).toLocaleString('en-US')} of “${error.hint}” left. Someone may have just moved some.`
      return Number(error.details) > 0
        ? `They only have ${Number(error.details).toLocaleString('en-US')}.`
        : 'They don’t have any of that right now.'
    case 'NOT_ALLOWED': return 'Only an admin can do that.'
    case 'NOT_ACTIVE': return 'That person has been deactivated, so they can’t be given anything.'
    case 'ALREADY_SAVED': return 'Your first try did save. Check what was logged, then start again for anything else.'
    case 'SPOOL_NEEDED': return 'Choose which filament you used.'
    case 'SPOOL_SHORT': return `Those spools are ${error.details} g short. Add another one, or weigh yours first.`
    case 'TOO_MANY': return 'That’s more than this assignment needs. Someone may have just logged some.'
    case 'TASK_CLOSED': return 'That assignment has changed. Refresh the page to see it.'
    case 'BAD_TASKS': return 'Something about this assignment changed. Refresh the page and try again.'
    case 'COURSE_FIRST': return 'Finish the clicker course on the Guides page first. An admin has to approve your first clicker.'
    case 'QUIZ_FIRST': return 'Take the quiz first.'
    case 'PHOTO_NEEDED': return 'Add a photo first.'
    case 'STILL_IN_STOCK': return 'Someone still has this. Its count has to be zero first.'
  }
  switch (error.code) {
    case '23505': return 'That’s already on the list.'
    case 'invalid_credentials': return 'That email and password don’t match.'
    case 'user_already_exists':
    case 'email_exists': return 'That email already has an account. Sign in instead.'
    case 'email_address_invalid':
    case 'validation_failed': return 'Enter a valid email address.'
    case 'weak_password': return 'Choose a longer password, at least 8 characters.'
    case 'same_password': return 'Choose a password that’s different from your current one.'
    case 'over_request_rate_limit': return 'Too many tries. Wait a little while, then try again.'
  }
  return 'Something went wrong. Check your connection and try again.'
}

/** Like friendlyError, but if the connection dropped, warns that the change may have been saved. */
export const stockError = (error: { message?: string; code?: string; details?: string | null; hint?: string | null } | null): string =>
  error && !error.code ? 'The connection dropped, so this may or may not have saved. Check what was logged before trying again.' : friendlyError(error)

/** For forms whose request ID makes it safe to press Save again. */
export const savingError = (error: { message?: string; code?: string; details?: string | null; hint?: string | null }): string =>
  error.code ? friendlyError(error) : 'The connection dropped. Press the button again, and it won’t be counted twice.'

export const amount = (n: number, unit: string) => n.toLocaleString('en-US') + (unit === 'grams' ? ' g' : '')

/** A short weight for totals: 640 g, 2.4 kg. */
export const weight = (grams: number) => (grams < 1000 ? `${grams} g` : `${(grams / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`)

/** 90 is "1.5 h", 20 is "20 min". */
export const duration = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${(minutes / 60).toLocaleString('en-US', { maximumFractionDigits: 1 })} h`)

export const dollars = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

/** Makes a spreadsheet file. Excel reads the first character to tell that it's UTF-8. */
export const toCsv = (rows: (string | number)[][]) =>
  '\ufeff' + rows.map((row) => row.map((cell) => {
    // A cell starting with = + - or @ would run as a formula, so a quote mark keeps it as text.
    const text = typeof cell === 'string' && /^[=+\-@\t\r]/.test(cell) ? "'" + cell : String(cell)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }).join(',')).join('\r\n')

/** counted(1, "flowers") is "1 flower". */
export function counted(n: number, plural: string): string {
  const one = plural.replace(/ies$/, 'y').replace(/(ch|sh|x|ss)es$/, '$1').replace(/([^s])s$/, '$1')
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : plural}`
}

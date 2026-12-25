/** "3D printer,  car, " becomes ["3D printer", "car"]. */
export const splitList = (text: string): string[] => [
  ...new Set(text.split(',').map((part) => part.trim()).filter(Boolean)),
]

/** Turns a database error into words a person can act on. */
export function friendlyError(error: { message?: string } | null): string {
  if (!error) return ''
  if (error.message === 'LAST_ADMIN') {
    return 'This is the only admin who has signed in. Make someone else an admin first, and have them sign in.'
  }
  return 'Something went wrong. Check your connection and try again.'
}

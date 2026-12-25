/** "3D printer,  car, " becomes ["3D printer", "car"]. */
export const splitList = (text: string): string[] => [
  ...new Set(text.split(',').map((part) => part.trim()).filter(Boolean)),
]

/** Turns a database or login error into words a person can act on. */
export function friendlyError(error: { message?: string; code?: string; status?: number } | null): string {
  if (!error) return ''
  if (error.message === 'LAST_ADMIN') {
    return 'This is the only admin who has signed in. Make someone else an admin first, and have them sign in.'
  }
  switch (error.code) {
    case 'invalid_credentials': return 'That email and password don’t match.'
    case 'otp_expired': return 'This link has expired or was already used.'
    case 'weak_password': return 'Choose a longer password, at least 12 characters.'
    case 'same_password': return 'Choose a password you haven’t used here before.'
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit': return 'Too many tries. Wait a little while, then try again.'
  }
  return 'Something went wrong. Check your connection and try again.'
}

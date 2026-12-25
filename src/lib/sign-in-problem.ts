/** Reads why Google sign-in failed from the address it sent the person back to. */
export function readSignInProblem(search: string, hash: string): string {
  const q = new URLSearchParams(search)
  const h = new URLSearchParams(hash.replace(/^#/, ''))
  if (!q.has('error') && !h.has('error')) return ''
  const code = q.get('error_code') ?? h.get('error_code')
  if (code === 'signup_disabled') {
    return 'That Google account hasn’t been added. Try another account, or ask an admin to add that exact email.'
  }
  if ((q.get('error') ?? h.get('error')) === 'access_denied') return 'Sign-in was cancelled.'
  return 'Google sign-in didn’t work. Try again.'
}

/** The same, then tidies the address so a refresh doesn't show the message again. */
export function takeSignInProblem(): string {
  const problem = readSignInProblem(window.location.search, window.location.hash)
  if (problem) window.history.replaceState(null, '', window.location.pathname)
  return problem
}

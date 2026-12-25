import { useState, type FormEvent, type ReactNode } from 'react'
import { replaceRoute } from '../lib/route.ts'
import { supabase } from '../lib/supabase.ts'
import { friendlyError } from '../lib/text.ts'

export function Cover({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="cover">
      <img src={import.meta.env.BASE_URL + 'logo.svg'} alt="Clicks for a Cause, youth-founded 501(c)(3) nonprofit" width="290" height="297" />
      <h1>{title}</h1>
      {children}
    </main>
  )
}

export const FormError = ({ children }: { children: string }) => <p className="err" role="alert">{children}</p>

/** Runs a form's work once at a time and shows a plain message if it fails. */
export function useSubmit(work: (form: FormData) => Promise<string | void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      setError((await work(form)) ?? '')
    } catch {
      setError(friendlyError({}))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, onSubmit }
}

export function SignIn() {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: String(form.get('email')).trim(),
      password: String(form.get('password')),
    })
    return friendlyError(error)
  })
  return (
    <Cover title="Welcome">
      <form onSubmit={onSubmit}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <FormError>{error}</FormError>
        <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <a className="link" href="#/forgot">Forgot your password?</a>
      <p>Accounts are by invitation. Ask an admin to add you.</p>
    </Cover>
  )
}

export function ForgotPassword() {
  const [sent, setSent] = useState(false)
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const { error } = await supabase.auth.resetPasswordForEmail(String(form.get('email')).trim())
    if (error) return friendlyError(error)
    setSent(true)
  })
  return (
    <Cover title="Reset password">
      {sent ? (
        <p className="note" role="status">If that email has an account, a link is on its way. It works for one day.</p>
      ) : (
        <form onSubmit={onSubmit}>
          <p>We’ll email you a link to choose a new password.</p>
          <label>Email<input name="email" type="email" autoComplete="username" required /></label>
          <FormError>{error}</FormError>
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send link'}</button>
        </form>
      )}
      <a className="link" href="#/">Back to sign in</a>
    </Cover>
  )
}

/**
 * Where the links in our emails land. The one-time code is only used when the person presses the
 * button, because some email systems open every link to scan it and would use the code up.
 */
export function Welcome({ query }: { query: URLSearchParams }) {
  const invited = query.get('type') !== 'recovery'
  const { busy, error, onSubmit } = useSubmit(async () => {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: query.get('token_hash') ?? '',
      type: invited ? 'invite' : 'recovery',
    })
    if (error) return friendlyError(error.status === 400 || error.status === 403 ? { code: 'otp_expired' } : error)
    replaceRoute('/password')
  })
  return (
    <Cover title={invited ? 'You’re invited' : 'Reset password'}>
      <form onSubmit={onSubmit}>
        <p>{invited ? 'Join the Clicks for a Cause team to see inventory and log your work.' : 'Continue to choose a new password.'}</p>
        <FormError>{error}</FormError>
        <button className="btn" disabled={busy}>{busy ? 'One moment…' : invited ? 'Accept invitation' : 'Continue'}</button>
      </form>
      {invited ? (
        <p>If the link has expired, ask an admin to send a new one.</p>
      ) : (
        <a className="link" href="#/forgot">Send a new link</a>
      )}
    </Cover>
  )
}

export function ChoosePassword() {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const password = String(form.get('password'))
    if (password.length < 12) return friendlyError({ code: 'weak_password' })
    if (password !== form.get('again')) return 'The two passwords don’t match.'
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return friendlyError(error)
    replaceRoute('/')
  })
  return (
    <Cover title="Choose a password">
      <form onSubmit={onSubmit}>
        <label>
          New password
          <input name="password" type="password" autoComplete="new-password" aria-describedby="rule" required />
          <span className="soft" id="rule">At least 12 characters</span>
        </label>
        <label>Type it again<input name="again" type="password" autoComplete="new-password" required /></label>
        <FormError>{error}</FormError>
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
      </form>
    </Cover>
  )
}

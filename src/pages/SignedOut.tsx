import { useState, type FormEvent, type ReactNode } from 'react'
import { supabase } from '../lib/supabase.ts'
import { friendlyError } from '../lib/text.ts'

export function Cover({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="cover">
      {/* The styles show the one that suits the theme. */}
      <img className="on-light" src={import.meta.env.BASE_URL + 'logo.svg'} alt="Clicks for a Cause, youth-founded 501(c)(3) nonprofit" width="290" height="297" />
      <img className="on-dark" src={import.meta.env.BASE_URL + 'logo-dark.svg'} alt="Clicks for a Cause, youth-founded 501(c)(3) nonprofit" width="290" height="297" />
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
      <a className="link" href="#/join">Make an account</a>
      <p>Forgot your password? Ask an admin to reset it.</p>
    </Cover>
  )
}

export function SignUp() {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const name = String(form.get('name')).trim()
    if (!name) return 'Enter your name.'
    const problem = checkPasswords(form)
    if (problem) return problem
    const { data, error } = await supabase.auth.signUp({
      email: String(form.get('email')).trim(),
      password: String(form.get('password')),
      options: { data: { name } },
    })
    if (error) return friendlyError(error)
    if (!data.session) return 'Accounts aren’t ready yet. An admin needs to turn off “Confirm email” in Supabase.'
    window.location.replace('#/')
  })
  return (
    <Cover title="Make an account">
      <form onSubmit={onSubmit}>
        <label>Your name<input name="name" maxLength={80} autoComplete="name" required /></label>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <NewPassword />
        <FormError>{error}</FormError>
        <button className="btn" disabled={busy}>{busy ? 'One moment…' : 'Make account'}</button>
      </form>
      <p>An admin has to approve you before you can see anything.</p>
      <a className="link" href="#/">I already have an account</a>
    </Cover>
  )
}

export const NewPassword = () => (
  <>
    <label>
      New password
      <input name="password" type="password" autoComplete="new-password" aria-describedby="rule" required />
      <span className="soft" id="rule">At least 10 characters</span>
    </label>
    <label>Type it again<input name="again" type="password" autoComplete="new-password" required /></label>
  </>
)

export function checkPasswords(form: FormData): string {
  if (String(form.get('password')).length < 10) return friendlyError({ code: 'weak_password' })
  return form.get('password') === form.get('again') ? '' : 'The two passwords don’t match.'
}

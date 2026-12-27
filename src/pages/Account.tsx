import { useState } from 'react'
import { useMe } from '../lib/me.ts'
import { supabase } from '../lib/supabase.ts'
import { useTheme, type Theme } from '../lib/theme.ts'
import { friendlyError } from '../lib/text.ts'
import { checkPasswords, FormError, NewPassword, useSubmit } from './SignedOut.tsx'

const THEMES: [Theme, string][] = [['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]

export function Account() {
  const { person, email, roles } = useMe()
  const [theme, setTheme] = useTheme()
  const [changing, setChanging] = useState(false)
  const [changed, setChanged] = useState(false)
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const problem = checkPasswords(form)
    if (problem) return problem
    const { error } = await supabase.auth.updateUser({ password: String(form.get('password')) })
    if (error) return friendlyError(error)
    setChanging(false)
    setChanged(true)
  })
  const details = [
    ['Name', person.name],
    ['Email', email],
    ['Role', roles.find((r) => r.key === person.role_key)?.name ?? person.role_key],
    ['Skills', person.skills.join(', ') || 'None listed'],
    ['Equipment', person.equipment.join(', ') || 'None listed'],
  ]
  return (
    <div className="narrow">
      <h1>Your account</h1>
      <p className="soft">Ask an admin to change these details.</p>
      <dl>
        {details.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <fieldset className="change">
        <legend>Colors on this device</legend>
        <div className="chips">
          {THEMES.map(([key, name]) => (
            <button key={key} type="button" className="chip" aria-pressed={theme === key} onClick={() => setTheme(key)}>{name}</button>
          ))}
        </div>
      </fieldset>
      {changed && <p className="note" role="status">Your password was changed.</p>}
      {changing && (
        <form className="change" onSubmit={onSubmit}>
          <NewPassword />
          <FormError>{error}</FormError>
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        </form>
      )}
      <div className="stack">
        <button className="btn alt" onClick={() => { setChanging(!changing); setChanged(false) }}>
          {changing ? 'Cancel' : 'Change password'}
        </button>
        <button className="btn alt" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button>
      </div>
    </div>
  )
}

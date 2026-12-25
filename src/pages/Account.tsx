import { useState } from 'react'
import { useMe } from '../lib/me.ts'
import { supabase } from '../lib/supabase.ts'
import { friendlyError } from '../lib/text.ts'
import { checkPasswords, FormError, NewPassword, useSubmit } from './SignedOut.tsx'

export function Account() {
  const { person, email, roles } = useMe()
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
    <>
      <h1>Your account</h1>
      <p className="soft">Ask an admin to change these details.</p>
      <dl>
        {details.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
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
    </>
  )
}

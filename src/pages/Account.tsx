import { useMe } from '../lib/me.ts'
import { supabase } from '../lib/supabase.ts'

export function Account() {
  const { person, email, roles } = useMe()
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
      <div className="stack">
        <a className="btn alt" href="#/password">Change password</a>
        <button className="btn alt" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button>
      </div>
    </>
  )
}

import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { supabase, type Person, type Role } from './supabase.ts'

export type Me = { person: Person; email: string; roles: Role[]; can: (permission: string) => boolean; reload: () => void }
type State =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'waiting' }
  | { status: 'no-access' }
  | { status: 'error' }
  | { status: 'ready'; me: Me }

export const MeContext = createContext<Me | null>(null)
export const useMe = () => useContext(MeContext)!

export const PERSON_COLUMNS = 'id, user_id, name, role_key, skills, equipment, active, print_hours'

export function useLogin(): State & { retry: () => void } {
  // undefined means we haven't checked yet; null means signed out.
  const [user, setUser] = useState<{ id: string; email: string } | null>()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const reload = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session ? { id: session.user.id, email: session.user.email ?? '' } : null
      // Supabase repeats this event, so keep the same object when nothing changed.
      setUser((now) => (now && next && now.id === next.id && now.email === next.email ? now : next))
    })
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (user === undefined) return
    if (user === null) return setState({ status: 'signed-out' })
    setState((now) => (now.status === 'signed-out' ? { status: 'loading' } : now))
    let current = true
    Promise.all([
      supabase.from('people').select(PERSON_COLUMNS).eq('user_id', user.id).maybeSingle<Person>(),
      supabase.from('roles').select('key, name').order('name').returns<Role[]>(),
      supabase.rpc('my_permissions'),
      supabase.rpc('my_access'),
    ]).then(([person, roles, permissions, access]) => {
      if (!current) return
      if (person.error || roles.error || permissions.error || access.error) return setState({ status: 'error' })
      if (access.data === 'waiting') return setState({ status: 'waiting' })
      if (!person.data?.active) return setState({ status: 'no-access' })
      const allowed = new Set(permissions.data as string[])
      setState({
        status: 'ready',
        me: { person: person.data, email: user.email, roles: roles.data, can: (p) => allowed.has(p), reload },
      })
    })
    return () => { current = false }
  }, [user, round, reload])

  return { ...state, retry: reload }
}

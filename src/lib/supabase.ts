import { createClient } from '@supabase/supabase-js'
import { takeSignInProblem } from './sign-in-problem.ts'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
if (!url || !key) throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY.')

// The publishable key is meant to be public. Row-level security protects the data.
// "pkce" makes Google's answer come back before the "#", so it never clashes with our page addresses.
export const signInProblem = takeSignInProblem()
export const supabase = createClient(url, key, {
  auth: { storageKey: 'clicks-operations-login', flowType: 'pkce' },
})

export type Person = {
  id: string
  user_id: string | null
  name: string
  role_key: string
  skills: string[]
  equipment: string[]
  active: boolean
}
export type Role = { key: string; name: string }
export type Account = { person_id: string; email: string; joined: boolean }

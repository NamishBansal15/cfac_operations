import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
if (!url || !key) throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY.')

// The publishable key is meant to be public. Row-level security protects the data.
export const supabase = createClient(url, key, {
  auth: { storageKey: 'clicks-operations-login', detectSessionInUrl: false },
})

export type Person = {
  id: string
  user_id: string | null
  name: string
  role_key: string
  skills: string[]
  equipment: string[]
  active: boolean
  /** Hours a day they can print. Empty means the usual number in settings. */
  print_hours: number | null
}
export type Role = { key: string; name: string }
export type Account = { person_id: string; email: string }
export type Waiting = { user_id: string; name: string; email: string }

export type Category = { key: string; name: string; unit: 'pieces' | 'grams'; low_at: number | null; printed: boolean }
export type ProductType = { key: string; name: string }
/** A color admins offer for parts or switches. */
export type Color = { id: string; kind: 'part' | 'switch'; name: string; swatch: string; active: boolean }
/** A filament the team uses. Each spool is a separate item. */
export type Filament = { id: string; brand: string; material: string; color: string; swatch: string; active: boolean }
export type Item = {
  id: string
  category_key: string
  type_key: string | null
  name: string
  theme: string
  color: string
  bud_color: string
  switch_color: string
  brand: string
  material: string
  swatch: string | null
  bud_swatch: string | null
  full_amount: number | null
  low_at: number | null
}
export type Holder = {
  id: string
  kind: 'person' | 'place' | 'outside'
  key: string | null
  name: string
  person_id: string | null
  can_give: boolean
  can_receive: boolean
  active: boolean
}
export type Holding = { item_id: string; holder_id: string; quantity: number }
export type Movement = {
  id: number
  logged_at: string
  quantity: number
  note: string
  reverses: number | null
  reversed: boolean
  logged_by: string
  logged_by_name: string
  item_id: string
  item_name: string
  theme: string
  type_key: string | null
  category_key: string
  unit: Category['unit']
  from_holder: string
  from_name: string
  to_name: string
  /** Set when several rows were saved, and are undone, together. Others' batches are hidden from volunteers. */
  batch: 'printed' | 'assembled' | 'problem' | 'delivered' | 'sold' | null
  photo: string | null
}
export type Setting = { key: string; value: number; name: string }
export type Printer = { id: string; name: string; active: boolean }
/** One person's part of an assignment, along with the assignment itself. */
export type Task = {
  id: string
  assignment_id: string
  person_id: string
  person_name: string
  quantity: number
  done: number
  due_on: string
  print_minutes: number
  hand_minutes: number
  status: 'assigned' | 'declined' | 'cancelled'
  reason: string
  type_key: string
  flower_id: string
  bud_id: string
  switch_id: string | null
  flower: string
  theme: string
  bud: string
  switch: string | null
  for_whom: string
  note: string
  /** How many the whole assignment needs. */
  whole: number
  needed_by: string | null
  cancelled_at: string | null
  asked_at: string
  delivered: boolean
}
export type TaskWork = { id: string; task_id: string; quantity: number }
export type WeighIn = {
  id: number
  logged_at: string
  expected: number
  counted: number
  missing: number
  item_name: string
  holder_name: string
  logged_by_name: string
}

/** Reads a whole table. Supabase returns at most 1,000 rows at a time and doesn't say when it stops. */
export async function readAll<T>(table: string, columns: string, orderBy: string[]): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    let query = supabase.from(table).select(columns)
    for (const column of orderBy) query = query.order(column)
    const { data, error } = await query.range(rows.length, rows.length + 999).returns<T[]>()
    if (error) throw error
    rows.push(...(data as T[]))
    if ((data as T[]).length < 1000) return rows
  }
}

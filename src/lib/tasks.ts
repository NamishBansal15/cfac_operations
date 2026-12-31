import { useCallback, useEffect, useState } from 'react'
import type { Printer, Setting, Task, TaskWork } from './supabase.ts'
import { readAll, supabase } from './supabase.ts'
import { counted } from './text.ts'

/** Sends any waiting emails. If it fails they keep waiting, and the next call tries again. */
export const sendEmails = () => void supabase.functions.invoke('send-emails').catch(() => undefined)

export const today = () => new Date().toLocaleDateString('en-CA')
const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
export const dayName = (date: string) => day.format(new Date(`${date}T12:00:00Z`))

export const what = (t: Task, amount = t.quantity) => counted(amount, `${t.type_key}s`)
export const looks = (t: Task) => [`${[t.theme, t.flower].filter(Boolean).join(' ')} flower`, `${t.bud} bud`, t.switch && `${t.switch} switch`].filter(Boolean).join(', ')

export async function readPlanning() {
  const [settings, printers, owned] = await Promise.all([
    readAll<Setting>('settings', '*', ['sort']),
    readAll<Printer>('printers', '*', ['name', 'id']),
    readAll<{ person_id: string; printer_id: string }>('person_printers', '*', ['person_id', 'printer_id']),
  ])
  return { settings, printers, owned }
}

/** Assignments, newest first. Volunteers only ever get their own. */
export function useTasks(person?: string) {
  const [tasks, setTasks] = useState<Task[]>()
  const [work, setWork] = useState<TaskWork[]>([])
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    let list = supabase.from('task_list').select('*').order('asked_at', { ascending: false }).order('person_name').order('id').limit(300)
    if (person) list = list.eq('person_id', person).eq('status', 'assigned')
    const { data, error } = await list.returns<Task[]>()
    const open = ((data ?? []) as Task[]).filter((t) => t.status === 'assigned' && !t.delivered).map((t) => t.id)
    const logged = person && open.length
      ? await supabase.from('task_work').select('*').in('task_id', open).is('undone_at', null).order('logged_at', { ascending: false }).returns<TaskWork[]>()
      : { data: [], error: null }
    setFailed(Boolean(error || logged.error))
    if (data) setTasks(data as Task[])
    if (logged.data) setWork(logged.data as TaskWork[])
  }, [person])
  useEffect(() => void load(), [load])
  return { tasks, work, failed, load }
}

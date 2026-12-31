import { useEffect, useState } from 'react'
import { GotSomething } from './GotSomething.tsx'
import type { Data } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { supabase, type Task, type TaskWork } from './lib/supabase.ts'
import { dayName, looks, sendEmails, today, useTasks, what } from './lib/tasks.ts'
import { counted, savingError, stockError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'
import { Printed } from './Printed.tsx'

/** What you've been asked to make, on your own page. */
export function MyTasks({ data, round, onChanged }: { data: Data; /** Changes when something else on the page was logged or undone. */ round: number; onChanged: (message: string) => void }) {
  const me = useMe()
  const { tasks, work, failed, load } = useTasks(me.person.id)
  const [open, setOpen] = useState<{ task: Task; to: 'log' | 'decline' }>()
  useEffect(() => { if (round) void load() }, [round, load])
  // Finished ones stay until they're delivered, so a mistake can still be undone.
  const mine = tasks?.filter((t) => !t.delivered && !t.cancelled_at).sort((a, b) => Number(a.done >= a.quantity) - Number(b.done >= b.quantity) || a.due_on.localeCompare(b.due_on)) ?? []
  const done = (message: string) => {
    setOpen(undefined)
    onChanged(message)
    sendEmails()
  }
  if (failed) return <p className="err" role="alert">Can’t load your assignments. <button className="link" onClick={() => void load()}>Try again</button></p>
  if (mine.length === 0) return null
  return (
    <section>
      <h2>Your assignments</h2>
      <div className="cards">
        {mine.map((t) => {
          const finished = t.done >= t.quantity
          const late = !finished && t.due_on < today()
          const last = work.find((w) => w.task_id === t.id)
          return (
            <div key={t.id} className="card">
              <b>{what(t)} for {t.for_whom}</b>
              <p>{looks(t)}</p>
              {t.note && <p>“{t.note}”</p>}
              <Progress done={t.done} of={t.quantity} />
              <p className={late ? 'err' : undefined}>{finished ? 'All done. Thank you!' : `${t.done} of ${t.quantity} done · ${late ? 'was due' : 'due'} ${dayName(t.due_on)}`}</p>
              <div className="chips">
                {!finished && <button className="btn" onClick={() => setOpen({ task: t, to: 'log' })}>Log progress</button>}
                {last && <UndoLast work={last} onDone={done} onFailed={onChanged} />}
                {!finished && <button className="link" onClick={() => setOpen({ task: t, to: 'decline' })}>I can’t do this</button>}
              </div>
            </div>
          )
        })}
      </div>
      {open?.to === 'log' && <LogProgress data={data} task={open.task} onSaved={onChanged} onClose={() => setOpen(undefined)} onDone={done} />}
      {open?.to === 'decline' && <Decline task={open.task} onClose={() => setOpen(undefined)} onDone={done} />}
    </section>
  )
}

export const Progress = ({ done, of }: { done: number; of: number }) => (
  <span className="bar" role="img" aria-label={`${done} of ${of} done`}><i style={{ width: `${Math.min(done / of, 1) * 100}%` }} /></span>
)

function UndoLast({ work, onDone, onFailed }: { work: TaskWork; onDone: (message: string) => void; onFailed: (message: string) => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!asking) return <button key="ask" className="link" onClick={() => setAsking(true)}>Undo last</button>
  return (
    <button key="yes" className="btn danger" disabled={busy} onClick={async () => {
      setBusy(true)
      const { error } = await supabase.rpc('undo_work', { work: work.id })
      setBusy(false)
      setAsking(false)
      if (error) onFailed(stockError(error))
      else onDone('Undone.')
    }}>Yes, undo {work.quantity}</button>
  )
}

type LogProps = { data: Data; task: Task; onSaved: (message: string) => void; onClose: () => void; onDone: (message: string) => void }

function LogProgress({ data, task, onSaved, onClose, onDone }: LogProps) {
  const me = useMe()
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const left = task.quantity - task.done
  const [typed, setTyped] = useState('')
  const [had, setHad] = useState(false)
  const [detour, setDetour] = useState<'printed' | 'got'>()
  const [request] = useState(() => crypto.randomUUID())
  const n = Number(typed)
  const whole = Number.isInteger(n) && n > 0
  const parts = [task.flower_id, task.bud_id, task.switch_id].flatMap((id) => {
    const row = data.rows.find((r) => r.id === id)
    return row ? [{ row, have: row.held.find((h) => h.holder.id === mine)?.quantity ?? 0 }] : []
  })
  const missing = whole && !had ? parts.filter((p) => p.have < n) : []
  const { busy, error, onSubmit } = useSubmit(async () => {
    if (!whole) return 'Enter how many you finished.'
    if (n > left) return `This assignment only needs ${left} more.`
    const { error } = had
      ? await supabase.rpc('use_finished', { request, task: task.id, amount: n })
      : await supabase.rpc('work_on_task', { request, task: task.id, amount: n })
    if (error) {
      if (had && error.message === 'NOT_ENOUGH') return `You have ${error.details || 0} finished ones that match and aren’t already counted for an assignment.`
      return savingError(error)
    }
    onDone(n === left ? 'That’s all of them. Nice work!' : `${counted(n, 'pieces')} counted. ${left - n} to go.`)
  })
  const back = (message: string) => { setDetour(undefined); onSaved(message) }
  if (detour === 'printed') {
    const start = Object.fromEntries(missing.filter((p) => p.row.category.printed).map((p) => [p.row.id, String(n - p.have)]))
    return <Printed data={data} start={start} onClose={() => setDetour(undefined)} onDone={back} />
  }
  if (detour === 'got') return <GotSomething data={data} onClose={() => setDetour(undefined)} onDone={back} />
  return (
    <Dialog title="Log progress" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <p>{looks(task)}. {left} to go.</p>
        <div className="chips">
          <button type="button" className="chip" aria-pressed={!had} onClick={() => setHad(false)}>I just assembled them</button>
          <button type="button" className="chip" aria-pressed={had} onClick={() => setHad(true)}>I already had them</button>
        </div>
        <label>
          How many?
          <input type="number" inputMode="numeric" min="1" max={left} step="1" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <p className="soft">{had ? 'Use this for finished ones you logged before.' : 'The parts will be taken off your stuff. Don’t log these again on your home page.'}</p>
        {missing.length > 0 && (
          <div className="note stack">
            <b>Log your parts first</b>
            <p>The app thinks you’re missing {missing.map((p) => counted(n - p.have, `${p.row.name} ${p.row.category_key}`)).join(' and ')}. How did you get them?</p>
            {missing.some((p) => p.row.category.printed) && <button type="button" className="btn alt" onClick={() => setDetour('printed')}>I printed them</button>}
            <button type="button" className="btn alt" onClick={() => setDetour('got')}>Someone gave them to me, or they’re new</button>
          </div>
        )}
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy || missing.length > 0}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Dialog>
  )
}

function Decline({ task, onClose, onDone }: { task: Task; onClose: () => void; onDone: (message: string) => void }) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const { error } = await supabase.rpc('decline_task', { task: task.id, why: String(form.get('why')) })
    if (error) return savingError(error)
    onDone('The admins will find someone else.')
  })
  return (
    <Dialog title="I can’t do this" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p>That’s okay. {task.done > 0 ? `The ${task.done} you finished still count.` : 'An admin will give it to someone else.'}</p>
        <label>Why? (optional)<input name="why" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn danger" disabled={busy}>{busy ? 'Saving…' : 'Tell the admins'}</button></div>
      </form>
    </Dialog>
  )
}

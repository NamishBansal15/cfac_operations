import { useEffect, useMemo, useState } from 'react'
import { addDays, plan, type Facts } from '../lib/assign.ts'
import { useInventory, type Data } from '../lib/inventory.ts'
import { PERSON_COLUMNS } from '../lib/me.ts'
import { supabase, type Person, type Printer, type Setting, type Task } from '../lib/supabase.ts'
import { dayName, looks, readPlanning, sendEmails, today, useTasks, what } from '../lib/tasks.ts'
import { counted, savingError } from '../lib/text.ts'
import { Progress } from '../MyTasks.tsx'
import { Dialog, useToast } from '../parts.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

export type Planning = { people: Person[]; settings: Setting[]; printers: Printer[]; owned: { person_id: string; printer_id: string }[] }
type Group = { first: Task; tasks: Task[]; done: number; free: number }
type Open = { to: 'new' } | { to: 'share'; group: Group } | { to: 'deliver'; group: Group } | { to: 'cancel'; group: Group } | { to: 'task'; task: Task }

/** Everything the team has been asked to make, and who's making it. For people who manage tasks. */
export function Assignments() {
  const { data, failed: noStock, load: loadStock } = useInventory()
  const { tasks, failed, load } = useTasks()
  const [planning, setPlanning] = useState<Planning>()
  const [stuck, setStuck] = useState(0)
  const [old, setOld] = useState(false)
  const [open, setOpen] = useState<Open>()
  const [toast, say] = useToast()
  useEffect(() => {
    void Promise.all([supabase.from('people').select(PERSON_COLUMNS).eq('active', true).order('name').returns<Person[]>(), readPlanning()])
      .then(([people, rest]) => people.data && setPlanning({ people: people.data as Person[], ...rest }), () => undefined)
    void supabase.rpc('emails_stuck').then(({ data }) => setStuck(data ?? 0))
  }, [])

  const groups = useMemo(() => {
    const byId = new Map<string, Task[]>()
    for (const t of tasks ?? []) byId.set(t.assignment_id, [...(byId.get(t.assignment_id) ?? []), t])
    return [...byId.values()].map((list): Group => {
      const taken = list.reduce((sum, t) => sum + (t.status === 'assigned' ? t.quantity : t.done), 0)
      return { first: list[0]!, tasks: list, done: list.reduce((sum, t) => sum + t.done, 0), free: list[0]!.whole - taken }
    })
  }, [tasks])
  const active = groups.filter((g) => !g.first.delivered && !g.first.cancelled_at)
  const shown = old ? groups.filter((g) => !active.includes(g)) : active
  const done = (message: string) => {
    setOpen(undefined)
    say(message)
    void load()
    void loadStock()
    sendEmails()
  }
  const close = () => setOpen(undefined)

  return (
    <>
      <div className="title">
        <h1>Assignments</h1>
        <button className="btn" disabled={!data || !planning} onClick={() => setOpen({ to: 'new' })}>New assignment</button>
      </div>
      {(failed || noStock) && <p className="err" role="alert">Can’t load everything. <button className="link" onClick={() => { void load(); void loadStock() }}>Try again</button></p>}
      {stuck > 0 && <p className="low">{counted(stuck, 'emails')} from the last two weeks didn’t send. Tell people yourself, and check that email is set up.</p>}
      <div className="chips tabs">
        <button className="chip" aria-pressed={!old} onClick={() => setOld(false)}>Active</button>
        <button className="chip" aria-pressed={old} onClick={() => setOld(true)}>Delivered or cancelled</button>
      </div>
      {!tasks && !failed && <p className="soft" role="status">Loading…</p>}
      {tasks && shown.length === 0 && <p className="note">{old ? 'Nothing here yet.' : 'Nothing to make right now. Press “New assignment” to add something.'}</p>}
      <div className="cards">
        {shown.map((g) => {
          const t = g.first
          return (
            <div key={t.assignment_id} className="card">
              <b>{what(t, t.whole)} for {t.for_whom}</b>
              <p>{looks(t)}</p>
              {t.note && <p>“{t.note}”</p>}
              <Progress done={g.done} of={t.whole} />
              <p>{t.delivered ? 'Delivered' : t.cancelled_at ? 'Cancelled' : `${g.done} of ${t.whole} done${t.needed_by ? ` · needed by ${dayName(t.needed_by)}` : ''}`}</p>
              {g.tasks.filter((x) => x.status === 'assigned' || x.done > 0 || x.status === 'declined').map((x) => {
                const late = x.status === 'assigned' && x.done < x.quantity && x.due_on < today()
                return (
                  <button key={x.id} className="row" disabled={old || x.status !== 'assigned'} aria-label={`Change ${x.person_name}’s part`} onClick={() => setOpen({ to: 'task', task: x })}>
                    <span className="grow">
                      <span className="name">{x.person_name}</span>
                      <small className={late ? 'err' : undefined}>
                        {x.status === 'declined' ? `Said no${x.reason ? `: “${x.reason}”` : ''}` : x.status === 'cancelled' ? 'Taken off' : x.done >= x.quantity ? 'Finished' : `${late ? 'Late, was due' : 'Due'} ${dayName(x.due_on)}`}
                      </small>
                    </span>
                    <span className="num">{x.done}/{x.quantity}</span>
                  </button>
                )
              })}
              {!old && (
                <div className="chips">
                  {g.free > 0 && <button className="btn" disabled={!data || !planning} onClick={() => setOpen({ to: 'share', group: g })}>Give out {g.free} more</button>}
                  {g.done > 0 && <button className={g.done >= t.whole ? 'btn' : 'btn alt'} disabled={!data} onClick={() => setOpen({ to: 'deliver', group: g })}>Delivered</button>}
                  <button className="link" onClick={() => setOpen({ to: 'cancel', group: g })}>Cancel it</button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {data && planning && open?.to === 'new' && <NewAssignment data={data} planning={planning} tasks={tasks ?? []} onClose={close} onDone={done} />}
      {data && planning && open?.to === 'share' && <ShareOut data={data} planning={planning} tasks={tasks ?? []} group={open.group} onClose={close} onDone={done} />}
      {data && open?.to === 'deliver' && <Deliver data={data} group={open.group} onClose={close} onDone={done} />}
      {open?.to === 'cancel' && <Cancel group={open.group} onClose={close} onDone={done} />}
      {open?.to === 'task' && <ChangeTask task={open.task} onClose={close} onDone={done} />}
      {toast}
    </>
  )
}

type Common = { onClose: () => void; onDone: (message: string) => void }
type PlanProps = Common & { data: Data; planning: Planning; tasks: Task[] }
type Line = { person: string; quantity: string; due_on: string; print_minutes: number; hand_minutes: number; why: string }

function factsFor({ data, planning, tasks }: Pick<PlanProps, 'data' | 'planning' | 'tasks'>, parts: string[], needed?: string): Facts {
  return {
    parts: parts.map((id) => data.rows.find((r) => r.id === id)!),
    printed: (category) => !!data.categories.find((c) => c.key === category)?.printed,
    spools: data.rows.filter((r) => r.category_key === 'filament'),
    sizes: data.sizes,
    helpers: planning.people.map((p) => ({ id: p.id, name: p.name, print_hours: p.print_hours, printer: planning.owned.some((o) => o.person_id === p.id) })),
    open: tasks.filter((t) => t.status === 'assigned' && !t.cancelled_at && t.done < t.quantity).map((t) => ({
      person_id: t.person_id, left: t.quantity - t.done, quantity: t.quantity, print_minutes: t.print_minutes, hand_minutes: t.hand_minutes,
      parts: [t.flower_id, t.bud_id, ...(t.switch_id ? [t.switch_id] : [])],
    })),
    settings: Object.fromEntries(planning.settings.map((s) => [s.key, Number(s.value)])),
    today: today(), needed,
  }
}

/** Who gets how many. It starts with the app's pick, and everything can be changed. */
function Split({ facts, people, quantity, lines, setLines }: { facts: Facts; people: Person[]; quantity: number; lines: Line[]; setLines: (lines: Line[]) => void }) {
  const picked = useMemo(() => plan(facts, quantity), []) // The pick is made once, when this step opens.
  useEffect(() => setLines(picked.shares.map((s) => ({ ...s, quantity: String(s.quantity) }))), [])
  const change = (i: number, more: Partial<Line>) => setLines(lines.map((l, at) => (at === i ? { ...l, ...more } : l)))
  const given = lines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)
  return (
    <>
      {picked.shares.length === 0 && <p className="note">Nobody has the parts, or a printer and filament, to make these right now. You can still pick someone.</p>}
      {picked.left > 0 && picked.shares.length > 0 && <p className="note">Nobody can make the other {picked.left} yet.{picked.short.length > 0 && ` The team needs ${picked.short.join(' and ')}.`} You can still give them to someone.</p>}
      {picked.guess && <p className="soft">Some print times aren’t filled in, so check the due dates yourself.</p>}
      {lines.map((l, i) => (
        <fieldset key={i} className="stack">
          <legend>{`Person ${i + 1}`}{l.why && <span className="soft">: {l.why.toLowerCase()}</span>}</legend>
          <select aria-label="Who" value={l.person} onChange={(e) => change(i, { person: e.target.value, why: '' })}>
            <option value="" disabled>Choose…</option>
            {people.map((p) => <option key={p.id} value={p.id} disabled={lines.some((o, at) => at !== i && o.person === p.id)}>{p.name}</option>)}
          </select>
          <div className="pair">
            <label>How many<input type="number" inputMode="numeric" min="1" value={l.quantity} onChange={(e) => change(i, { quantity: e.target.value })} /></label>
            <label>Due<input type="date" value={l.due_on} min={today()} onChange={(e) => change(i, { due_on: e.target.value })} /></label>
          </div>
          {facts.needed && l.due_on > facts.needed && <p className="err">That’s after the day it’s needed.</p>}
          <button type="button" className="link" onClick={() => setLines(lines.filter((_, at) => at !== i))}>Remove</button>
        </fieldset>
      ))}
      <button type="button" className="btn alt" onClick={() => setLines([...lines, { person: '', quantity: String(Math.max(quantity - given, 0) || ''), due_on: facts.needed ?? addDays(today(), 7), print_minutes: 0, hand_minutes: 0, why: '' }])}>Add a person</button>
      <p className={given > quantity ? 'err' : 'soft'}>{given} of {quantity} given out</p>
    </>
  )
}

const checkLines = (lines: Line[]) =>
  lines.length === 0 || lines.some((l) => !l.person || !l.due_on || !Number.isInteger(Number(l.quantity)) || Number(l.quantity) < 1) ? 'Choose a person, an amount and a due date on each line.' : ''
const toSplit = (lines: Line[], perPiece: number) => lines.map((l) => {
  const n = Number(l.quantity)
  return { person: l.person, quantity: n, due_on: l.due_on, print_minutes: l.print_minutes, hand_minutes: Math.round(n * perPiece) }
})

function NewAssignment({ data, planning, tasks, onClose, onDone }: PlanProps) {
  const [request] = useState(() => crypto.randomUUID())
  const [type, setType] = useState(data.types[0]!.key)
  const [picks, setPicks] = useState<Record<string, string>>({})
  const [more, setMore] = useState({ quantity: '', for_whom: '', needed_by: '', note: '' })
  const [step, setStep] = useState<'what' | 'who'>('what')
  const [lines, setLines] = useState<Line[]>([])
  const place = (key: string) => (['flowers', 'buds'].indexOf(key) + 1 || 9)
  const needs = data.recipe.filter((r) => r.type_key === type).sort((a, b) => place(a.category_key) - place(b.category_key)).map((r) => {
    const choices = data.rows.filter((x) => x.category_key === r.category_key && (x.type_key === type || x.type_key === null))
    return { key: r.category_key, choices, picked: choices.find((c) => c.id === picks[`${type} ${r.category_key}`]) ?? (choices.length === 1 ? choices[0] : undefined) }
  })
  const quantity = Number(more.quantity)
  const facts = step === 'who' ? factsFor({ data, planning, tasks }, needs.map((n) => n.picked!.id), more.needed_by || undefined) : undefined
  const { busy, error, onSubmit } = useSubmit(async () => {
    if (step === 'what') {
      if (needs.some((n) => !n.picked)) return 'Choose every part.'
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return 'Enter how many as a whole number.'
      if (!more.for_whom.trim()) return 'Enter who it’s for.'
      setStep('who')
      return
    }
    const problem = checkLines(lines)
    if (problem) return problem
    if (lines.reduce((sum, l) => sum + Number(l.quantity), 0) !== quantity) return `The amounts have to add up to ${quantity}.`
    const part = (key: string) => needs.find((n) => n.key === key)?.picked!.id ?? null
    const { error } = await supabase.rpc('create_assignment', {
      request,
      details: { type, flower: part('flowers'), bud: part('buds'), switch: part('switches'), quantity, for_whom: more.for_whom.trim(), needed_by: more.needed_by || null, note: more.note.trim() },
      split: toSplit(lines, Number(facts!.settings.assembly_minutes)),
    })
    if (error) return savingError(error)
    onDone('Assignment made. Everyone on it will get an email if email is set up.')
  })
  const field = (name: keyof typeof more) => ({ value: more[name], onChange: (e: { target: { value: string } }) => setMore({ ...more, [name]: e.target.value }) })
  return (
    <Dialog title={step === 'what' ? 'New assignment' : 'Who’s making them?'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        {step === 'what' ? (
          <>
            <div className="chips">
              {data.types.map((t) => <button key={t.key} type="button" className="chip" aria-pressed={type === t.key} onClick={() => setType(t.key)}>{`${t.name}s`}</button>)}
            </div>
            {needs.map((n) => (
              <label key={n.key}>
                {`Which ${counted(1, n.key).slice(2)}?`}
                <select value={n.picked?.id ?? ''} onChange={(e) => setPicks({ ...picks, [`${type} ${n.key}`]: e.target.value })}>
                  <option value="" disabled>Choose…</option>
                  {n.choices.map((r) => <option key={r.id} value={r.id}>{`${[r.theme, r.name].filter(Boolean).join(' ')}, team has ${r.total}`}</option>)}
                </select>
              </label>
            ))}
            <label>How many?<input type="number" inputMode="numeric" min="1" step="1" {...field('quantity')} /></label>
            <label>Who’s it for?<input maxLength={80} autoComplete="off" placeholder="A school, hospital or event" {...field('for_whom')} /></label>
            <label>Needed by (optional)<input type="date" min={today()} {...field('needed_by')} /></label>
            <label>Note (optional)<input maxLength={500} autoComplete="off" {...field('note')} /></label>
          </>
        ) : (
          <>
            <button type="button" className="link" onClick={() => setStep('what')}>← Change what’s needed</button>
            <Split facts={facts!} people={planning.people} quantity={quantity} lines={lines} setLines={setLines} />
          </>
        )}
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : step === 'what' ? 'Next: who’s making them' : 'Assign it'}</button></div>
      </form>
    </Dialog>
  )
}

function ShareOut({ data, planning, tasks, group, onClose, onDone }: PlanProps & { group: Group }) {
  const t = group.first
  const [lines, setLines] = useState<Line[]>([])
  // Don't suggest anyone who already said no. An admin can still pick them.
  const willing = planning.people.filter((p) => !group.tasks.some((x) => x.person_id === p.id && x.status !== 'assigned'))
  const facts = factsFor({ data, planning: { ...planning, people: willing }, tasks }, [t.flower_id, t.bud_id, ...(t.switch_id ? [t.switch_id] : [])], t.needed_by ?? undefined)
  const { busy, error, onSubmit } = useSubmit(async () => {
    const problem = checkLines(lines)
    if (problem) return problem
    const { error } = await supabase.rpc('add_tasks', { assignment: t.assignment_id, split: toSplit(lines, Number(facts.settings.assembly_minutes)) })
    if (error) return error.message === 'BAD_TASKS' ? `Only ${group.free} still need someone. Refresh the page if that looks wrong.` : savingError(error)
    onDone('Given out.')
  })
  return (
    <Dialog title={`Give out ${group.free} more`} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <Split facts={facts} people={planning.people} quantity={group.free} lines={lines} setLines={setLines} />
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Assign it'}</button></div>
      </form>
    </Dialog>
  )
}

function Deliver({ data, group, onClose, onDone }: Common & { data: Data; group: Group }) {
  const t = group.first
  const [request] = useState(() => crypto.randomUUID())
  const [how, setHow] = useState<'donated' | 'sold'>('donated')
  const same = (a: string, b: string | null | undefined) => a.toLowerCase() === (b ?? '').toLowerCase()
  const color = (id: string | null) => data.rows.find((r) => r.id === id)?.color
  const item = data.rows.find((r) => r.category_key === 'finished' && r.type_key === t.type_key && same(r.theme, t.theme)
    && same(r.color, color(t.flower_id)) && same(r.bud_color, color(t.bud_id)) && same(r.switch_color, color(t.switch_id)))
  // Take them from the people who made them, then from anyone else who has some.
  const makers = group.tasks.map((x) => x.person_id)
  const held = [...(item?.held ?? [])].sort((a, b) => Number(makers.includes(b.holder.person_id ?? '')) - Number(makers.includes(a.holder.person_id ?? '')))
  const [from, setFrom] = useState<Record<string, string>>(() => {
    let left = Math.min(t.whole, group.done)
    return Object.fromEntries(held.map((h) => {
      const made = group.tasks.filter((x) => x.person_id === h.holder.person_id).reduce((sum, x) => sum + x.done, 0)
      const n = Math.min(left, h.quantity, made || left)
      left -= n
      return [h.holder.id, String(n || '')]
    }))
  })
  const total = held.reduce((sum, h) => sum + (Number(from[h.holder.id]) || 0), 0)
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const things = held.filter((h) => Number(from[h.holder.id])).map((h) => ({ holder: h.holder.id, item: item!.id, quantity: Number(from[h.holder.id]) }))
    if (things.length === 0) return 'Enter how many went out.'
    const { error } = await supabase.rpc('deliver', { request, how, whom: t.for_whom, day: form.get('day'), things, assignment: t.assignment_id })
    if (error) return savingError(error)
    onDone('Delivered, and taken out of stock.')
  })
  return (
    <Dialog title={`Delivered to ${t.for_whom}`} onClose={onClose}>
      {!item || held.length === 0 ? <p className="note">Nobody has any finished ones that match. Check who has them on the Inventory page.</p> : (
        <form onSubmit={onSubmit}>
          <div className="chips">
            <button type="button" className="chip" aria-pressed={how === 'donated'} onClick={() => setHow('donated')}>Donated</button>
            <button type="button" className="chip" aria-pressed={how === 'sold'} onClick={() => setHow('sold')}>Paid for</button>
          </div>
          {how === 'sold' && <p className="soft">This takes them out of stock. Add the money under Sales.</p>}
          {held.map((h) => (
            <label key={h.holder.id}>
              {`From ${h.holder.name}, who has ${h.quantity}`}
              <input type="number" inputMode="numeric" min="0" max={h.quantity} step="1" placeholder="0" value={from[h.holder.id] ?? ''} onChange={(e) => setFrom({ ...from, [h.holder.id]: e.target.value })} />
            </label>
          ))}
          <label>Day<input name="day" type="date" defaultValue={today()} max={today()} required /></label>
          {total < t.whole && <p className="low">That’s {total} of {t.whole}. This closes the assignment.</p>}
          <FormError>{error}</FormError>
          <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : `Deliver ${total}`}</button></div>
        </form>
      )}
    </Dialog>
  )
}

function Cancel({ group, onClose, onDone }: Common & { group: Group }) {
  const { busy, error, onSubmit } = useSubmit(async () => {
    const { error } = await supabase.rpc('cancel_assignment', { assignment: group.first.assignment_id })
    if (error) return savingError(error)
    onDone('Cancelled.')
  })
  return (
    <Dialog title="Cancel this assignment?" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p>Anyone still working on it will get an email. {group.done > 0 && `The ${group.done} already made stay in stock.`} This can’t be undone.</p>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn danger" disabled={busy}>{busy ? 'Saving…' : 'Yes, cancel it'}</button></div>
      </form>
    </Dialog>
  )
}

function ChangeTask({ task, onClose, onDone }: Common & { task: Task }) {
  const [asking, setAsking] = useState(false)
  const save = async (change: { new_due?: string; take_off?: boolean }, message: string) => {
    const { error } = await supabase.rpc('change_task', { task: task.id, ...change })
    if (error) return savingError(error)
    onDone(message)
  }
  const due = useSubmit((form) => save({ new_due: String(form.get('due')) }, 'New due date saved.'))
  const off = useSubmit(() => save({ take_off: true }, `${task.person_name} is off this one.`))
  return (
    <Dialog title={`${task.person_name}: ${what(task)}`} onClose={onClose}>
      <form onSubmit={due.onSubmit}>
        <label>Due<input name="due" type="date" defaultValue={task.due_on} required /></label>
        <FormError>{due.error}</FormError>
        <div className="end"><button className="btn" disabled={due.busy}>{due.busy ? 'Saving…' : 'Save'}</button></div>
      </form>
      {task.done < task.quantity && (
        <form className="access" onSubmit={off.onSubmit}>
          {asking
            ? <button key="yes" className="btn danger" disabled={off.busy}>Yes, take {task.person_name} off</button>
            : <button key="ask" type="button" className="btn danger" onClick={() => setAsking(true)}>Take {task.person_name} off this</button>}
          <FormError>{off.error}</FormError>
        </form>
      )}
    </Dialog>
  )
}

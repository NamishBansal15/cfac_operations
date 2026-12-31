import { useCallback, useEffect, useState } from 'react'
import { PersonFlower } from '../Flower.tsx'
import { heldBy, summary, useInventory } from '../lib/inventory.ts'
import { PERSON_COLUMNS, useMe } from '../lib/me.ts'
import { supabase, type Account, type Person, type Printer, type Waiting } from '../lib/supabase.ts'
import { readPlanning } from '../lib/tasks.ts'
import { friendlyError, splitList } from '../lib/text.ts'
import { Dialog, useToast } from '../parts.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

type Row = Person & { account?: Account; printers: string[] }

export function People() {
  const { roles, can, reload: reloadMe } = useMe()
  const manage = can('people.manage')
  const [people, setPeople] = useState<Row[]>()
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [printers, setPrinters] = useState<Printer[]>([])
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<Row | Waiting>()
  const stock = useInventory().data
  const [toast, setMessage] = useToast()

  const load = useCallback(async () => {
    const planning = readPlanning().catch(() => null)
    const [list, accounts, asking] = await Promise.all([
      supabase.from('people').select(PERSON_COLUMNS).order('name').returns<Person[]>(),
      manage ? supabase.rpc('people_accounts') : { data: [], error: null },
      manage ? supabase.rpc('people_waiting') : { data: [], error: null },
    ])
    const rest = await planning
    const bad = list.error || accounts.error || asking.error || !rest
    setFailed(Boolean(bad))
    if (bad || !list.data) return
    setWaiting(asking.data as Waiting[])
    const byPerson = new Map((accounts.data as Account[]).map((a) => [a.person_id, a]))
    setPrinters(rest.printers.filter((p) => p.active))
    setPeople((list.data as Person[]).map((p) => ({ ...p, account: byPerson.get(p.id), printers: rest.owned.filter((o) => o.person_id === p.id).map((o) => o.printer_id) })))
  }, [manage])
  useEffect(() => void load(), [load])

  const done = (text: string) => {
    setOpen(undefined)
    setMessage(text)
    void load()
    reloadMe() // In case an admin edited themselves.
  }

  const has = (p: Person) => {
    const holder = stock?.holders.find((h) => h.person_id === p.id)
    return stock && holder ? summary(heldBy(stock.rows, holder.id), stock.categories) : ''
  }
  const groups = [
    ...roles.map((r) => ({ title: r.name + 's', rows: people?.filter((p) => p.active && p.role_key === r.key) })),
    ...(manage ? [{ title: 'Deactivated', rows: people?.filter((p) => !p.active) }] : []),
  ]
  // Skills are free text. These three get a new team started; the rest come from what people already have.
  const skills = [...new Set(['Printing', 'Assembly', 'Delivery', ...(people ?? []).flatMap((p) => p.skills)])]

  return (
    <>
      <h1>People</h1>
      <p className="soft">Tap someone to see everything they have.</p>
      {failed && <p className="err" role="alert">Can’t load people. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {!people && !failed && <p className="soft" role="status">Loading…</p>}
      {waiting.length > 0 && (
        <section>
          <h2>Waiting for approval</h2>
          <ul className="list">
            {waiting.map((w) => (
              <li className="row" key={w.user_id}>
                <PersonFlower id={w.user_id} name={w.name || w.email} />
                <div className="grow">
                  <span className="name">{w.name || 'No name given'}</span>
                  <div className="soft">{w.email}</div>
                </div>
                <button className="btn" onClick={() => setOpen(w)} aria-label={`Review ${w.name || w.email}`}>Review</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {groups.map(({ title, rows }) => rows?.length ? (
        <section key={title}>
          <h2>{title}</h2>
          <ul className="list">
            {rows.map((p) => (
              <PersonRow key={p.id} person={p} printers={printers.filter((x) => p.printers.includes(x.id)).map((x) => x.name)} has={has(p)} manage={manage} onEdit={() => setOpen(p)} />
            ))}
          </ul>
        </section>
      ) : null)}
      {open && !('id' in open) && <ReviewDialog waiting={open} onClose={() => setOpen(undefined)} onDone={done} />}
      {open && 'id' in open && <EditDialog person={open} has={has(open)} skills={skills} printers={printers} onClose={() => setOpen(undefined)} onDone={done} />}
      {toast}
    </>
  )
}

function PersonRow({ person, printers, has, manage, onEdit }: { person: Row; printers: string[]; has: string; manage: boolean; onEdit: () => void }) {
  return (
    <li className="row">
      <a className="person" href={`#/people/${person.id}`} aria-label={`See what ${person.name} has`}>
        <PersonFlower id={person.id} name={person.name} />
        <div className="grow">
          <span className="name">{person.name}</span>
          <div>{has || 'Nothing right now'}</div>
          {person.account && <div className="soft">{person.account.email}</div>}
          {person.skills.length > 0 && <div className="soft">{person.skills.join(', ')}</div>}
          {printers.length + person.equipment.length > 0 && <div className="soft">Has {[...printers, ...person.equipment].join(', ')}</div>}
        </div>
      </a>
      {manage && (
        <button className="btn alt" onClick={onEdit} aria-label={`Edit ${person.name}`}>Edit</button>
      )}
    </li>
  )
}

function RolePicker({ value }: { value: string }) {
  const { roles } = useMe()
  return (
    <label>
      Role
      <select name="role" defaultValue={value}>
        {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
      </select>
    </label>
  )
}

function SkillPicker({ known, value, onChange }: { known: string[]; value: string[]; onChange: (skills: string[]) => void }) {
  const [text, setText] = useState('')
  const all = [...new Set([...known, ...value])]
  const add = () => {
    // Reuse the existing spelling, so "printing" doesn't become a second skill.
    const added = splitList(text).map((t) => all.find((k) => k.toLowerCase() === t.toLowerCase()) ?? t)
    onChange([...new Set([...value, ...added])])
    setText('')
  }
  return (
    <fieldset>
      <legend>Skills</legend>
      <div className="chips">
        {all.map((skill) => {
          const on = value.includes(skill)
          return (
            <button key={skill} type="button" className="chip" aria-pressed={on}
              onClick={() => onChange(on ? value.filter((s) => s !== skill) : [...value, skill])}>
              {skill}
            </button>
          )
        })}
      </div>
      <div className="add">
        <input aria-label="Another skill" placeholder="Another skill" maxLength={60} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <button type="button" className="btn alt" onClick={add} disabled={!text.trim()}>Add</button>
      </div>
    </fieldset>
  )
}

function ReviewDialog({ waiting, onClose, onDone }: { waiting: Waiting; onClose: () => void; onDone: (message: string) => void }) {
  const [rejecting, setRejecting] = useState(false)
  const approve = useSubmit(async (form) => {
    const name = String(form.get('name')).trim()
    if (!name) return 'Enter a name.'
    const { error } = await supabase.rpc('approve_person', {
      waiting_user: waiting.user_id, person_name: name, person_role: form.get('role'),
    })
    if (error) return friendlyError(error)
    onDone(`${name} can use the app now.`)
  })
  const reject = useSubmit(async () => {
    const { error } = await supabase.rpc('reject_person', { waiting_user: waiting.user_id })
    if (error) return friendlyError(error)
    onDone('That account was removed.')
  })
  return (
    <Dialog title="Approve this person?" onClose={onClose}>
      <form onSubmit={approve.onSubmit}>
        <p>Anyone can type any name, so check with them that <b>{waiting.email}</b> is really their account.</p>
        <label>Name<input name="name" defaultValue={waiting.name} maxLength={80} autoComplete="off" required /></label>
        <RolePicker value="volunteer" />
        <FormError>{approve.error}</FormError>
        <div className="end">
          <button className="btn" disabled={approve.busy}>{approve.busy ? 'Saving…' : 'Approve'}</button>
        </div>
      </form>
      <form className="access" onSubmit={reject.onSubmit}>
        {rejecting ? (
          // The keys keep these as two separate buttons. Without them, one tap presses both.
          <button key="yes" className="btn danger" disabled={reject.busy}>Yes, remove this account</button>
        ) : (
          <button key="ask" type="button" className="btn danger" onClick={() => setRejecting(true)}>I don’t know them</button>
        )}
        <FormError>{reject.error}</FormError>
      </form>
    </Dialog>
  )
}

type EditProps = { person: Row; has: string; skills: string[]; printers: Printer[]; onClose: () => void; onDone: (message: string) => void }

function EditDialog({ person, has, skills: known, printers, onClose, onDone }: EditProps) {
  const me = useMe()
  const [skills, setSkills] = useState(person.skills)
  const [owned, setOwned] = useState(person.printers)
  const [confirming, setConfirming] = useState(false)

  const save = async (changes: Partial<Person>) => {
    const { data, error } = await supabase.from('people').update(changes).eq('id', person.id).select('id')
    if (error) return friendlyError(error)
    // The database answers "no rows" rather than an error when it refuses an edit.
    if (data.length !== 1) return 'That wasn’t saved. You may no longer be an admin.'
    return ''
  }

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const name = String(form.get('name')).trim()
    if (!name) return 'Enter a name.'
    const problem = await save({
      name,
      role_key: String(form.get('role')),
      skills,
      equipment: splitList(String(form.get('equipment'))),
      print_hours: Number(form.get('print_hours')) || null,
    })
    if (problem) return problem
    const added = owned.filter((id) => !person.printers.includes(id))
    const removed = person.printers.filter((id) => !owned.includes(id))
    const [more, fewer] = await Promise.all([
      added.length ? supabase.from('person_printers').upsert(added.map((printer_id) => ({ person_id: person.id, printer_id })), { ignoreDuplicates: true }) : { error: null },
      removed.length ? supabase.from('person_printers').delete().eq('person_id', person.id).in('printer_id', removed) : { error: null },
    ])
    if (more.error || fewer.error) return friendlyError(more.error ?? fewer.error)
    onDone(`${name} was updated.`)
  })
  const [password, setPassword] = useState('')
  const reset = useSubmit(async () => {
    const { data, error } = await supabase.functions.invoke('reset-password', { body: { person_id: person.id } })
    if (error) {
      const answer = await (error.context as Response | undefined)?.json?.().catch(() => null)
      return answer?.error ?? friendlyError({})
    }
    setPassword(data.password)
  })
  const access = useSubmit(async () => {
    const problem = await save({ active: !person.active })
    if (problem) return problem
    onDone(person.active ? `${person.name} no longer has access.` : `${person.name} has access again.`)
  })

  return (
    <Dialog title={`Edit ${person.name}`} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <label>Name<input name="name" defaultValue={person.name} maxLength={80} autoComplete="off" required /></label>
        <RolePicker value={person.role_key} />
        <SkillPicker known={known} value={skills} onChange={setSkills} />
        <fieldset>
          <legend>Printers</legend>
          {printers.length === 0 && <p className="soft">Add your printers first, under Inventory, then “Colors and settings”.</p>}
          <div className="chips">
            {printers.map((p) => (
              <button key={p.id} type="button" className="chip" aria-pressed={owned.includes(p.id)}
                onClick={() => setOwned(owned.includes(p.id) ? owned.filter((id) => id !== p.id) : [...owned, p.id])}>{p.name}</button>
            ))}
          </div>
        </fieldset>
        {owned.length > 0 && <label>Hours a day they can print (optional)<input name="print_hours" type="number" inputMode="decimal" min="0.5" max="24" step="0.5" defaultValue={person.print_hours ?? ''} /></label>}
        <label>Other equipment<input name="equipment" defaultValue={person.equipment.join(', ')} placeholder="Car, soldering iron" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
      {person.active && person.user_id !== me.person.user_id && (
        <form className="access" onSubmit={reset.onSubmit}>
          {password ? (
            <div role="status">
              <p>Send this temporary password to {person.name} privately. It’s shown only once. They should change it on their account page.</p>
              <p className="note secret">{password}</p>
            </div>
          ) : (
            <button className="btn alt" disabled={reset.busy}>{reset.busy ? 'One moment…' : 'Reset their password'}</button>
          )}
          <FormError>{reset.error}</FormError>
        </form>
      )}
      <form className="access" onSubmit={access.onSubmit}>
        {!person.active ? (
          <button className="btn alt" disabled={access.busy}>Give access again</button>
        ) : confirming ? (
          <>
            {has && <p className="low">{person.name} still has {has}. You can collect it before or after this, from their page.</p>}
            <p>{person.name} will lose access right away. Their history stays, and you can undo this.</p>
            <button className="btn danger" disabled={access.busy}>Yes, deactivate {person.name}</button>
          </>
        ) : (
          <button type="button" className="btn danger" onClick={() => setConfirming(true)}>Deactivate {person.name}</button>
        )}
        <FormError>{access.error}</FormError>
      </form>
    </Dialog>
  )
}

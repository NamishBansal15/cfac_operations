import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PersonFlower } from '../Flower.tsx'
import { PERSON_COLUMNS, useMe } from '../lib/me.ts'
import { supabase, type Account, type Person } from '../lib/supabase.ts'
import { friendlyError, splitList } from '../lib/text.ts'
import { FormError, useSubmit } from './SignedOut.tsx'

type Row = Person & { account?: Account }

export function People() {
  const { roles, can, reload: reloadMe } = useMe()
  const manage = can('people.manage')
  const [people, setPeople] = useState<Row[]>()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<'invite' | Row>()
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const [list, accounts] = await Promise.all([
      supabase.from('people').select(PERSON_COLUMNS).order('name').returns<Person[]>(),
      manage ? supabase.rpc('people_accounts') : { data: [], error: null },
    ])
    setFailed(Boolean(list.error || accounts.error))
    if (list.error || accounts.error) return
    const byPerson = new Map((accounts.data as Account[]).map((a) => [a.person_id, a]))
    setPeople(list.data.map((p) => ({ ...p, account: byPerson.get(p.id) })))
  }, [manage])
  useEffect(() => void load(), [load])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])

  const done = (text: string) => {
    setOpen(undefined)
    setMessage(text)
    void load()
    reloadMe() // In case an admin edited themselves.
  }

  const groups = [
    ...roles.map((r) => ({ title: r.name + 's', rows: people?.filter((p) => p.active && p.role_key === r.key) })),
    ...(manage ? [{ title: 'Deactivated', rows: people?.filter((p) => !p.active) }] : []),
  ]
  // Skills are free text. These three get a new team started; the rest come from what people already have.
  const skills = [...new Set(['Printing', 'Assembly', 'Delivery', ...(people ?? []).flatMap((p) => p.skills)])]

  return (
    <>
      <div className="title">
        <h1>People</h1>
        {manage && <button className="btn" onClick={() => setOpen('invite')}>Invite someone</button>}
      </div>
      {failed && <p className="err" role="alert">Can’t load people. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {!people && !failed && <p className="soft" role="status">Loading…</p>}
      {groups.map(({ title, rows }) => rows?.length ? (
        <section key={title}>
          <h2>{title}</h2>
          <ul>
            {rows.map((p) => (
              <PersonRow key={p.id} person={p} manage={manage} onEdit={() => setOpen(p)} onMessage={setMessage} />
            ))}
          </ul>
        </section>
      ) : null)}
      {open === 'invite' && <InviteDialog skills={skills} onClose={() => setOpen(undefined)} onDone={done} />}
      {open && open !== 'invite' && <EditDialog person={open} skills={skills} onClose={() => setOpen(undefined)} onDone={done} />}
      <div className="toast" role="status">{message}</div>
    </>
  )
}

function PersonRow({ person, manage, onEdit, onMessage }: {
  person: Row; manage: boolean; onEdit: () => void; onMessage: (text: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const waiting = manage && person.active && person.account && !person.account.joined
  const resend = async () => {
    setBusy(true)
    onMessage((await invite({ resend_to: person.id })) || `New invitation sent to ${person.name}.`)
    setBusy(false)
  }
  return (
    <li className="row">
      <PersonFlower id={person.id} name={person.name} />
      <div className="grow">
        <span className="name">{person.name}</span>
        {waiting && <span className="tag">Invited</span>}
        {person.account && <div className="soft">{person.account.email}</div>}
        {person.skills.length > 0 && <div>{person.skills.join(', ')}</div>}
        {person.equipment.length > 0 && <div className="soft">Has {person.equipment.join(', ')}</div>}
      </div>
      {manage && (
        <div className="actions">
          <button className="btn alt" onClick={onEdit} aria-label={`Edit ${person.name}`}>Edit</button>
          {waiting && <button className="btn alt" onClick={resend} disabled={busy} aria-label={`Resend invitation to ${person.name}`}>Resend</button>}
        </div>
      )}
    </li>
  )
}

/** Calls the server function. Returns a message if it failed. */
async function invite(body: object): Promise<string> {
  const { error } = await supabase.functions.invoke('invite-person', { body })
  if (!error) return ''
  const answer = await (error.context as Response | undefined)?.json?.().catch(() => null)
  return answer?.error ?? friendlyError({})
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="dialog-title">
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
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

type DialogProps = { skills: string[]; onClose: () => void; onDone: (message: string) => void }

function InviteDialog({ skills: known, onClose, onDone }: DialogProps) {
  const [skills, setSkills] = useState<string[]>([])
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const name = String(form.get('name')).trim()
    const problem = await invite({
      name,
      email: String(form.get('email')).trim(),
      role_key: form.get('role'),
      skills,
      equipment: splitList(String(form.get('equipment'))),
    })
    if (problem) return problem
    onDone(`Invitation sent to ${name}.`)
  })
  return (
    <Dialog title="Invite someone" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <label>Name<input name="name" maxLength={80} autoComplete="off" required /></label>
        <label>Email<input name="email" type="email" autoComplete="off" required /></label>
        <RolePicker value="volunteer" />
        <SkillPicker known={known} value={skills} onChange={setSkills} />
        <label>Equipment (optional)<input name="equipment" placeholder="3D printer, car" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button type="button" className="btn alt" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
        </div>
      </form>
    </Dialog>
  )
}

function EditDialog({ person, skills: known, onClose, onDone }: DialogProps & { person: Row }) {
  const [skills, setSkills] = useState(person.skills)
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
    })
    if (problem) return problem
    onDone(`${name} was updated.`)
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
        <label>Equipment<input name="equipment" defaultValue={person.equipment.join(', ')} placeholder="3D printer, car" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button type="button" className="btn alt" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
      <form className="access" onSubmit={access.onSubmit}>
        {!person.active ? (
          <button className="btn alt" disabled={access.busy}>Give access again</button>
        ) : confirming ? (
          <>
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

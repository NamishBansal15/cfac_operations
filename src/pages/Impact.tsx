import { useState } from 'react'
import { Bars, monthName } from '../Bars.tsx'
import { heldBy, useInventory, type Data } from '../lib/inventory.ts'
import { useMe } from '../lib/me.ts'
import { supabase } from '../lib/supabase.ts'
import { dayName, today } from '../lib/tasks.ts'
import { counted, duration, savingError, stockError } from '../lib/text.ts'
import { groupBy, rowsOf, useList } from '../lib/useList.ts'
import { Dialog, useToast } from '../parts.tsx'
import { asThings, pickedFrom, PickList, type Chosen } from '../PickList.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

type Totals = { made: number; donated: number; places: number; minutes: number; months: { month: string; donated: number }[] }
type Hour = { id: string; person_id: string; person_name: string; day: string; minutes: number; what: string; status: 'waiting' | 'approved' | 'rejected' }
type Delivery = { id: string; kind: 'donated' | 'sold'; for_whom: string; happened_on: string; quantity: number }

const read = async () => {
  const [totals, hours, deliveries] = await Promise.all([
    supabase.rpc('impact'),
    supabase.from('hour_list').select('*').order('day', { ascending: false }).order('logged_at', { ascending: false }).order('id').limit(1000),
    supabase.from('delivery_list').select('*').eq('kind', 'donated').order('happened_on', { ascending: false }).order('id').limit(50),
  ])
  return { totals: rowsOf<Totals>(totals), hours: rowsOf<Hour[]>(hours), deliveries: rowsOf<Delivery[]>(deliveries) }
}

/** What the team has done. Everyone sees the totals and their own hours; admins see all of it. */
export function Impact() {
  const me = useMe()
  const [manage, seesAll] = [me.can('hours.manage'), me.can('stock.manage')]
  const { data, failed, load } = useList(read)
  const [open, setOpen] = useState<'hours' | 'donation'>()
  const [limit, setLimit] = useState(8)
  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()
  const done = (message: string) => { setOpen(undefined); say(message); void load() }

  if (!data) {
    return failed
      ? <p className="err" role="alert">Can’t load this page. <button className="link" onClick={() => void load()}>Try again</button></p>
      : <p className="soft" role="status">Loading…</p>
  }
  const { totals, hours, deliveries } = data
  const first = totals.months.findIndex((m) => m.donated > 0)
  const mine = hours.filter((h) => h.person_id === me.person.id)
  const approved = (list: Hour[]) => list.filter((h) => h.status === 'approved').reduce((sum, h) => sum + h.minutes, 0)
  const waiting = [...groupBy(hours.filter((h) => h.status === 'waiting'), (h) => h.person_id).values()]
  const people = [...groupBy(hours, (h) => h.person_id).values()].map((list): [string, number] => [list[0]!.person_name, approved(list)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
  const review = async (list: Hour[], good: boolean) => {
    setBusy(true)
    const { error } = await supabase.rpc('review_hours', { ids: list.map((h) => h.id), good })
    setBusy(false)
    done(error ? stockError(error) : good ? `${duration(list.reduce((sum, h) => sum + h.minutes, 0))} approved.` : 'Not counted.')
  }
  const undo = async (id: string) => {
    const { data: rows } = await supabase.from('movements').select('id').eq('request_id', id).order('id').limit(1)
    const { error } = rows?.[0] ? await supabase.rpc('reverse_movement', { movement: rows[0].id }) : { error: { message: '' } }
    done(error ? stockError(error) : 'Undone, and back in stock.')
  }

  return (
    <>
      <div className="title">
        <h1>Impact</h1>
        <div className="end">
          {me.can('sales.manage') && <a className="btn alt" href="#/sales">Sales</a>}
          {seesAll && <button className="btn alt" onClick={() => setOpen('donation')}>Log a donation</button>}
          <button className="btn" onClick={() => setOpen('hours')}>Add hours</button>
        </div>
      </div>
      {failed && <p className="err" role="alert">Can’t refresh this page. <button className="link" onClick={() => void load()}>Try again</button></p>}
      <div className="make stats">
        <div><b>{totals.donated.toLocaleString('en-US')}</b><p>donated</p></div>
        <div><b>{totals.places.toLocaleString('en-US')}</b><p>{totals.places === 1 ? 'place helped' : 'places helped'}</p></div>
        <div><b>{totals.made.toLocaleString('en-US')}</b><p>made in the app</p></div>
        <div><b>{duration(totals.minutes)}</b><p>volunteered</p></div>
      </div>
      {manage && waiting.length > 0 && (
        <section>
          <h2>Hours to approve</h2>
          <div className="cards">
            {waiting.map((list) => (
              <div key={list[0]!.person_id} className="card">
                <b>{list[0]!.person_name}: {duration(list.reduce((sum, h) => sum + h.minutes, 0))}</b>
                {list.slice(0, 6).map((h) => <p key={h.id}>{dayName(h.day)}: {h.what}, {duration(h.minutes)} <button className="link" disabled={busy} aria-label={`Don’t count ${h.what}`} onClick={() => void review([h], false)}>Don’t count</button></p>)}
                {list.length > 6 && <p className="soft">And {list.length - 6} more</p>}
                <div className="chips"><button className="btn" disabled={busy} onClick={() => void review(list, true)}>Approve all</button></div>
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2>Donated each month</h2>
        {first < 0 ? <p className="soft">Nothing in the last year yet.</p> : <Bars rows={totals.months.slice(first).map((m) => [monthName(m.month), m.donated])} />}
      </section>
      {manage && people.length > 0 && <section><h2>Approved hours</h2><Bars rows={people} show={duration} /></section>}
      {seesAll && (
        <section>
          <h2>Donations</h2>
          {deliveries.length === 0 && <p className="soft">Nothing yet.</p>}
          <ul>{deliveries.map((d) => <Line key={d.id} title={d.for_whom} about={`${dayName(d.happened_on)} · ${counted(d.quantity, 'pieces')}`} onUndo={() => undo(d.id)} />)}</ul>
        </section>
      )}
      <section>
        <h2>My hours</h2>
        <p>{duration(approved(mine))} approved{mine.some((h) => h.status === 'waiting') && `, ${duration(mine.filter((h) => h.status === 'waiting').reduce((sum, h) => sum + h.minutes, 0))} waiting`}</p>
        <p className="soft">Printing and assembling are added for you. That’s your hands-on time, not the hours a printer runs.</p>
        <ul>{mine.slice(0, limit).map((h) => (
          <li key={h.id} className="row"><span className="grow">{h.what}<small>{dayName(h.day)} · {{ waiting: 'Waiting', approved: 'Approved', rejected: 'Not counted' }[h.status]}</small></span><span>{duration(h.minutes)}</span></li>
        ))}</ul>
        {mine.length > limit && <p className="foot"><button className="btn alt" onClick={() => setLimit(limit + 30)}>Show more</button></p>}
      </section>
      {open === 'hours' && <AddHours onClose={() => setOpen(undefined)} onDone={done} />}
      {open === 'donation' && <Donation onClose={() => setOpen(undefined)} onDone={done} />}
      {toast}
    </>
  )
}

/** One thing in a list, with an Undo that asks first. */
export function Line({ title, about, right, onUndo }: { title: string; about: string; right?: string; onUndo: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <li className="row">
      <span className="grow"><span className="name">{title}</span><small>{about}</small></span>
      {right && <span className="num">{right}</span>}
      {asking
        ? <button key="yes" className="btn danger" disabled={busy} onClick={async () => { setBusy(true); await onUndo(); setBusy(false); setAsking(false) }}>Yes, undo</button>
        : <button key="ask" className="btn alt" aria-label={`Undo ${title}`} onClick={() => setAsking(true)}>Undo</button>}
    </li>
  )
}

type Common = { onClose: () => void; onDone: (message: string) => void }

function AddHours({ onClose, onDone }: Common) {
  const [request] = useState(() => crypto.randomUUID())
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const minutes = Math.round(Number(form.get('hours')) * 60)
    const what = String(form.get('what')).trim()
    if (!what) return 'Say what you did.'
    if (!(minutes >= 1 && minutes <= 1440)) return 'Enter how many hours, up to 24.'
    const { error } = await supabase.rpc('log_hours', { request, day: form.get('day'), minutes, what })
    if (error) return savingError(error)
    onDone('Added. It counts once an admin approves it.')
  })
  return (
    <Dialog title="Add hours" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <p className="soft">For events, deliveries, meetings and anything else. Printing and assembling are already counted.</p>
        <label>What did you do?<input name="what" maxLength={200} autoComplete="off" /></label>
        <div className="pair">
          <label>Hours<input name="hours" type="number" inputMode="decimal" min="0.25" max="24" step="0.25" /></label>
          <label>Day<input name="day" type="date" defaultValue={today()} max={today()} /></label>
        </div>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Add'}</button></div>
      </form>
    </Dialog>
  )
}

function Donation({ onClose, onDone }: Common) {
  const { data, failed } = useInventory()
  return (
    <Dialog title="Log a donation" onClose={onClose}>
      {data ? <DonationForm data={data} onDone={onDone} /> : <p className="soft" role="status">{failed ? 'Can’t load the stock. Close this and try again.' : 'Loading…'}</p>}
    </Dialog>
  )
}

function DonationForm({ data, onDone }: { data: Data; onDone: (message: string) => void }) {
  const [request] = useState(() => crypto.randomUUID())
  const { holder, picker, picked, chosen } = useFinished(data)
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const whom = String(form.get('whom')).trim()
    if (!whom) return 'Enter who they went to.'
    if (picked.length === 0) return 'Choose what was donated.'
    const things = asThings(picked, chosen).map((t) => ({ ...t, holder }))
    const { error } = await supabase.rpc('deliver', { request, how: 'donated', whom, day: form.get('day'), things })
    if (error) return savingError(error)
    onDone('Donation logged, and taken out of stock.')
  })
  return (
    <form onSubmit={onSubmit} noValidate>
      <p className="soft">If this was an assignment, press “Delivered” on it instead.</p>
      <label>Who did they go to?<input name="whom" maxLength={80} autoComplete="off" /></label>
      <label>Day<input name="day" type="date" defaultValue={today()} max={today()} /></label>
      {picker}
      <FormError>{error}</FormError>
      <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Log it'}</button></div>
    </form>
  )
}

/** Picks finished things from whoever has them. */
export function useFinished(data: Data) {
  const me = useMe()
  const finished = data.rows.filter((r) => r.category_key === 'finished')
  const holders = data.holders.filter((h) => finished.some((r) => r.held.some((x) => x.holder.id === h.id)))
  const [who, setWho] = useState('')
  const [chosen, setChosen] = useState<Chosen>({})
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const holder = holders.find((h) => h.id === who)?.id ?? holders.find((h) => h.id === mine)?.id ?? holders[0]?.id ?? mine
  const rows = heldBy(finished, holder)
  const picker = holders.length === 0 ? <p className="note">Nobody has any finished ones in the app yet.</p> : (
    <>
      <label>
        From whose stuff?
        <select value={holder} onChange={(e) => { setWho(e.target.value); setChosen({}) }}>{holders.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select>
      </label>
      <PickList rows={rows} types={data.types} chosen={chosen} limited onChange={(id, value) => setChosen((now) => ({ ...now, [id]: value }))} />
    </>
  )
  return { holder, picker, picked: pickedFrom(rows, chosen), chosen, clear: () => setChosen({}) }
}

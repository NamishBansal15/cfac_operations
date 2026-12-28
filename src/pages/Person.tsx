import { useEffect, useState } from 'react'
import { useFilters } from '../filters.tsx'
import { PersonFlower } from '../Flower.tsx'
import { HandOver } from '../HandOver.tsx'
import { heldBy, summary, useInventory } from '../lib/inventory.ts'
import { PERSON_COLUMNS, useMe } from '../lib/me.ts'
import { supabase, type Person } from '../lib/supabase.ts'
import { useToast } from '../parts.tsx'
import { ItemDialog, StockList } from '../stock.tsx'
import { Home } from './Home.tsx'

/** Everything one person has. Your own page is Home. */
export function PersonPage({ id }: { id: string }) {
  return id === useMe().person.id ? <Home /> : <Teammate id={id} />
}

function Teammate({ id }: { id: string }) {
  const me = useMe()
  const manage = me.can('stock.manage')
  const { data, failed, load } = useInventory()
  // undefined means still loading; null means there's no such person.
  const [person, setPerson] = useState<Person | null>()
  const [lost, setLost] = useState(false)
  const filters = useFilters()
  const [openId, setOpenId] = useState<string>()
  const [handing, setHanding] = useState<'give' | 'get'>()
  const [toast, say] = useToast()

  useEffect(() => {
    if (person !== undefined || lost) return
    void supabase.from('people').select(PERSON_COLUMNS).eq('id', id).maybeSingle<Person>().then(({ data, error }) => {
      // The database also objects when the address isn't a real ID, which is just "no such person".
      if (error && !error.code) setLost(true)
      else setPerson(data)
    })
  }, [id, person, lost])

  if (person === null) {
    return <><h1>Nobody here</h1><p className="note">That person isn’t on the team. <a href="#/people">See everyone</a></p></>
  }
  if (!data || !person) {
    return failed || lost
      ? <p className="err" role="alert">Can’t load this page. <button className="link" onClick={() => { setLost(false); void load() }}>Try again</button></p>
      : <p className="soft" role="status">Loading…</p>
  }

  const holder = data.holders.find((h) => h.person_id === id)!
  const mine = data.holders.find((h) => h.person_id === me.person.id)!
  const rows = heldBy(data.rows, holder.id)
  const open = data.rows.find((r) => r.id === openId)
  const done = (message: string) => {
    setOpenId(undefined)
    setHanding(undefined)
    say(message)
    void load()
  }
  const role = me.roles.find((r) => r.key === person.role_key)?.name

  return (
    <>
      <a className="link" href="#/people">← Everyone</a>
      <div className="who">
        <PersonFlower id={person.id} name={person.name} />
        <div className="grow">
          <h1>{person.name}</h1>
          <p className="soft">{person.active ? role : 'Deactivated'}{person.skills.length > 0 && ` · ${person.skills.join(', ')}`}</p>
          <p>{summary(rows, data.categories) || 'Nothing right now'}</p>
        </div>
      </div>
      <div className="chips">
        {person.active && <button className="btn" onClick={() => setHanding('give')}>Give to them</button>}
        {(person.active || manage) && <button className="btn alt" onClick={() => setHanding('get')}>Get from them</button>}
        {manage && <a className="btn alt" href={`#/history?who=${holder.id}`}>History</a>}
      </div>
      {failed && <p className="err" role="alert">Can’t refresh this page. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {rows.length > 0 && <StockList data={data} rows={rows} filters={filters} person onOpen={setOpenId} />}
      {handing && (
        <HandOver
          data={data}
          from={handing === 'give' ? mine.id : holder.id}
          to={handing === 'give' ? holder.id : mine.id}
          onClose={() => setHanding(undefined)} onDone={done}
        />
      )}
      {open && <ItemDialog row={open} data={data} onClose={() => setOpenId(undefined)} onDone={done} />}
      {toast}
    </>
  )
}

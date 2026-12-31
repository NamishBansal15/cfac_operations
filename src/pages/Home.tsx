import { useEffect, useState } from 'react'
import { Assembled } from '../Assembled.tsx'
import { useFilters } from '../filters.tsx'
import { PersonFlower } from '../Flower.tsx'
import { GotSomething } from '../GotSomething.tsx'
import { HandOver } from '../HandOver.tsx'
import { heldBy, summary, useInventory } from '../lib/inventory.ts'
import { useMe } from '../lib/me.ts'
import { supabase, type Movement } from '../lib/supabase.ts'
import { stockError } from '../lib/text.ts'
import { MyTasks } from '../MyTasks.tsx'
import { useToast } from '../parts.tsx'
import { Printed } from '../Printed.tsx'
import { Problem } from '../Problem.tsx'
import { ItemDialog, StockList } from '../stock.tsx'
import { Entry } from './History.tsx'

/** Your own page: log what you made or got, see what you have, and undo your mistakes. */
export function Home() {
  const me = useMe()
  const manage = me.can('stock.manage')
  const { data, failed, load } = useInventory()
  const filters = useFilters()
  const [open, setOpen] = useState<'printed' | 'assembled' | 'got' | 'gave' | 'problem'>()
  const [openId, setOpenId] = useState<string>()
  const [round, setRound] = useState(0)
  const [toast, say] = useToast()

  const refresh = () => {
    void load()
    setRound((n) => n + 1)
  }
  const done = (message: string) => {
    setOpen(undefined)
    setOpenId(undefined)
    say(message)
    refresh()
  }

  if (!data) {
    return failed
      ? <p className="err" role="alert">Can’t load your page. <button className="link" onClick={() => void load()}>Try again</button></p>
      : <p className="soft" role="status">Loading…</p>
  }
  const mine = data.holders.find((h) => h.person_id === me.person.id)!
  const rows = heldBy(data.rows, mine.id)
  const item = data.rows.find((r) => r.id === openId)
  const close = () => setOpen(undefined)

  return (
    <>
      <div className="who">
        <PersonFlower id={me.person.id} name={me.person.name} />
        <div className="grow">
          <h1>{manage ? 'My stuff' : `Hi, ${me.person.name.split(' ')[0]}`}</h1>
          <p>{rows.length ? `You have ${summary(rows, data.categories)}` : 'You don’t have anything right now'}</p>
        </div>
      </div>
      <MyTasks round={round} data={data} onChanged={(message) => { say(message); refresh() }} />
      <div className="tiles">
        <button className="tile" onClick={() => setOpen('printed')}><b>I printed something</b>Flowers and buds you made</button>
        <button className="tile" onClick={() => setOpen('assembled')}><b>I assembled something</b>Finished clickers and spinners</button>
        <button className="tile" onClick={() => setOpen('got')}><b>I got something</b>From a teammate, or brand new</button>
        <button className="tile" onClick={() => setOpen('gave')}><b>I gave something</b>Hand it over to a teammate</button>
        <button className="tile oops" onClick={() => setOpen('problem')}><b>Something went wrong</b>Failed prints, stuck or broken parts</button>
      </div>
      {failed && <p className="err" role="alert">Can’t refresh this page. <button className="link" onClick={refresh}>Try again</button></p>}
      {rows.length > 0 && <StockList data={data} rows={rows} filters={filters} person onOpen={setOpenId} />}
      <Lately round={round} onUndone={done} onFailed={say} />

      {open === 'printed' && <Printed data={data} onClose={close} onDone={done} />}
      {open === 'assembled' && <Assembled data={data} onSaved={(message) => { say(message); refresh() }} onClose={close} onDone={done} />}
      {open === 'problem' && <Problem data={data} onClose={close} onDone={done} />}
      {open === 'got' && <GotSomething data={data} onClose={close} onDone={done} />}
      {open === 'gave' && <HandOver data={data} from={mine.id} to="" side="gave" onClose={close} onDone={done} />}
      {item && <ItemDialog row={item} data={data} onClose={() => setOpenId(undefined)} onDone={done} />}
      {toast}
    </>
  )
}

type LatelyProps = { round: number; onUndone: (message: string) => void; onFailed: (message: string) => void }

/** The last things you logged yourself. */
function Lately({ round, onUndone, onFailed }: LatelyProps) {
  const id = useMe().person.id
  const [limit, setLimit] = useState(5)
  const [rows, setRows] = useState<Movement[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    void supabase.from('history').select('*').eq('logged_by', id).order('id', { ascending: false }).limit(limit + 1)
      .returns<Movement[]>().then(({ data, error }) => {
        if (!current) return
        setFailed(Boolean(error))
        if (data) setRows(data as Movement[])
      })
    return () => { current = false }
  }, [id, limit, round])

  const undo = async (m: Movement) => {
    const { error } = await supabase.rpc('reverse_movement', { movement: m.id })
    if (error) onFailed(stockError(error))
    else onUndone('Undone. Both entries stay in the log.')
  }
  return (
    <section>
      <h2>What I logged lately</h2>
      {failed && <p className="err" role="alert">Can’t load this part. Refresh the page to try again.</p>}
      {rows?.length === 0 && <p className="soft">Nothing yet.</p>}
      <ul>{rows?.slice(0, limit).map((m) => <Entry key={m.id} m={m} onUndo={() => undo(m)} />)}</ul>
      {rows && rows.length > limit && <p className="foot"><button className="btn alt" onClick={() => setLimit(limit + 15)}>Show more</button></p>}
    </section>
  )
}

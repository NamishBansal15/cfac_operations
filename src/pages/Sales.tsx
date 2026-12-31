import { useState } from 'react'
import { Bars, monthName } from '../Bars.tsx'
import { useInventory, type Data } from '../lib/inventory.ts'
import { supabase } from '../lib/supabase.ts'
import { dayName, today } from '../lib/tasks.ts'
import { counted, dollars, savingError, stockError } from '../lib/text.ts'
import { groupBy, rowsOf, useList } from '../lib/useList.ts'
import { useToast } from '../parts.tsx'
import { asThings } from '../PickList.tsx'
import { Line, useFinished } from './Impact.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

type Sale = { id: string; event: string; paid_by: 'cash' | 'hcb'; cents: number; happened_on: string; quantity: number; logged_at: string }

const read = async () => {
  const sales: Sale[] = []
  // Supabase returns at most 1,000 rows at a time.
  for (;;) {
    const more = rowsOf<Sale[]>(await supabase.from('sale_list').select('*').order('logged_at', { ascending: false }).order('id').range(sales.length, sales.length + 999))
    sales.push(...more)
    if (more.length < 1000) break
  }
  const prices = rowsOf<{ key: string; value: number }[]>(await supabase.from('settings').select('key, value').like('key', 'price_%'))
  return { sales, prices: Object.fromEntries(prices.map((p) => [p.key.slice(6), Number(p.value)])) }
}

/** The selling screen for events, and what's been sold. Only for people who manage sales. */
export function Sales() {
  const { data, failed, load } = useList(read)
  const stock = useInventory()
  const [limit, setLimit] = useState(10)
  const [toast, say] = useToast()
  const again = (message: string) => { say(message); void load(); void stock.load() }
  if (!data || !stock.data) {
    return failed || stock.failed
      ? <p className="err" role="alert">Can’t load sales. <button className="link" onClick={() => { void load(); void stock.load() }}>Try again</button></p>
      : <p className="soft" role="status">Loading…</p>
  }
  const { sales } = data
  const sum = (list: Sale[]) => list.reduce((n, s) => n + s.cents, 0)
  const by = (key: (s: Sale) => string) => [...groupBy(sales, key)].map(([name, list]): [string, number] => [name, sum(list)])
  const months = by((s) => s.happened_on.slice(0, 7)).sort((a, b) => a[0].localeCompare(b[0])).slice(-12).map(([m, n]): [string, number] => [monthName(m), n])
  const undo = async (id: string) => {
    const { error } = await supabase.rpc('undo_sale', { sale: id })
    again(error ? stockError(error) : 'Undone, and back in stock.')
  }
  return (
    <>
      <a className="link" href="#/impact">← Impact</a>
      <h1>Sales</h1>
      <div className="two">
        <section>
          <h2>Sell something</h2>
          <Sell data={stock.data} prices={data.prices} events={[...new Set(sales.map((s) => s.event))]} onDone={again} />
        </section>
        <section>
          <h2>Totals</h2>
          <div className="make stats">
            <div><b>{dollars(sum(sales))}</b><p>all together</p></div>
            <div><b>{dollars(sum(sales.filter((s) => s.paid_by === 'cash')))}</b><p>cash</p></div>
            <div><b>{dollars(sum(sales.filter((s) => s.paid_by === 'hcb')))}</b><p>HCB</p></div>
            <div><b>{sales.reduce((n, s) => n + s.quantity, 0).toLocaleString('en-US')}</b><p>pieces sold</p></div>
          </div>
          {sales.length > 0 && <><h3>By event</h3><Bars rows={by((s) => s.event).sort((a, b) => b[1] - a[1]).slice(0, 10)} show={dollars} /><h3>By month</h3><Bars rows={months} show={dollars} /></>}
        </section>
      </div>
      <section>
        <h2>Latest sales</h2>
        {sales.length === 0 && <p className="soft">Nothing yet.</p>}
        <ul>{sales.slice(0, limit).map((s) => (
          <Line key={s.id} title={s.event} right={dollars(s.cents)} onUndo={() => undo(s.id)}
            about={`${dayName(s.happened_on)} · ${s.quantity ? counted(s.quantity, 'pieces') : 'Money only'} · ${s.paid_by === 'cash' ? 'Cash' : 'HCB'}`} />
        ))}</ul>
        {sales.length > limit && <p className="foot"><button className="btn alt" onClick={() => setLimit(limit + 30)}>Show more</button></p>}
      </section>
      {toast}
    </>
  )
}

/** Stays filled in with the event and the seller, so the next sale is quick. */
function Sell({ data, prices, events, onDone }: { data: Data; prices: Record<string, number>; events: string[]; onDone: (message: string) => void }) {
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [paid, setPaid] = useState<'cash' | 'hcb'>()
  const [money, setMoney] = useState<string>()
  const [event, setEvent] = useState(events[0] ?? '')
  const [day, setDay] = useState(today())
  const { holder, picker, picked, chosen, clear } = useFinished(data)
  const usual = picked.reduce((sum, r) => sum + (Number(chosen[r.id]) || 0) * (prices[r.type_key ?? ''] ?? 0), 0)
  const shown = money ?? (usual ? usual.toFixed(2) : '')
  const { busy, error, onSubmit } = useSubmit(async () => {
    if (!event.trim()) return 'Enter the event, or where you sold them.'
    if (shown === '' || !(Number(shown) >= 0) || Number(shown) > 100000) return 'Enter how much money you got.'
    if (!paid) return 'Choose cash or HCB.'
    for (const r of picked) if (!Number.isInteger(Number(chosen[r.id])) || Number(chosen[r.id]) > r.total) return `They only have ${r.total} of ${r.name}.`
    if (picked.length === 0 && Number(shown) === 0) return 'Choose what you sold.'
    const { error } = await supabase.rpc('sell', {
      request, event: event.trim(), paid_by: paid, cents: Math.round(Number(shown) * 100), day, holder, things: asThings(picked, chosen),
    })
    if (error) return savingError(error)
    onDone(`${dollars(Math.round(Number(shown) * 100))} saved.`)
    setRequest(crypto.randomUUID())
    setMoney(undefined)
    setPaid(undefined)
    clear()
  })
  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="pair">
        <label>Event or place<input value={event} maxLength={80} list="events" autoComplete="off" onChange={(e) => setEvent(e.target.value)} /></label>
        <datalist id="events">{events.map((e) => <option key={e} value={e} />)}</datalist>
        <label>Day<input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></label>
      </div>
      {picker}
      <label>Money, in dollars<input type="number" inputMode="decimal" min="0" step="0.01" value={shown} onChange={(e) => setMoney(e.target.value)} /></label>
      <div className="chips">
        <button type="button" className="chip" aria-pressed={paid === 'cash'} onClick={() => setPaid('cash')}>Cash</button>
        <button type="button" className="chip" aria-pressed={paid === 'hcb'} onClick={() => setPaid('hcb')}>HCB</button>
      </div>
      <p className="soft">To add money without taking anything out of stock, leave the amounts empty.</p>
      <FormError>{error}</FormError>
      <button className="btn" disabled={busy}>{busy ? 'Saving…' : shown ? `Save ${dollars(Math.round(Number(shown) * 100) || 0)} sale` : 'Save sale'}</button>
    </form>
  )
}

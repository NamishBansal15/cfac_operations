import { useEffect, useRef, useState } from 'react'
import { useMe } from '../lib/me.ts'
import { useRoute } from '../lib/route.ts'
import { supabase, type Category, type Holder, type Movement } from '../lib/supabase.ts'
import { amount, stockError } from '../lib/text.ts'
import { useToast } from '../parts.tsx'

const PAGE = 30
const when = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

export function History() {
  const item = useRoute().params.get('item')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [holder, setHolder] = useState('')
  const [lists, setLists] = useState<{ categories: Category[]; holders: Holder[] }>({ categories: [], holders: [] })
  const [rows, setRows] = useState<Movement[]>()
  const [more, setMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState(0)
  const [toast, say] = useToast()

  useEffect(() => {
    void Promise.all([
      supabase.from('categories').select('key, name, unit, low_at').order('sort').returns<Category[]>(),
      supabase.from('holder_list').select('*').order('kind', { ascending: false }).order('name').returns<Holder[]>(),
    ]).then(([categories, holders]) => setLists({ categories: categories.data ?? [], holders: holders.data ?? [] }))
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300)
    return () => clearTimeout(timer)
  }, [typed])

  const read = async (before?: number) => {
    let query = supabase.from('history').select('*').order('id', { ascending: false }).limit(PAGE + 1)
    if (before) query = query.lt('id', before)
    if (item) query = query.eq('item_id', item)
    if (category) query = query.eq('category_key', category)
    if (holder) query = query.or(`from_holder.eq.${holder},to_holder.eq.${holder}`)
    for (const word of search.split(/\s+/).filter(Boolean)) {
      query = query.ilike('search_text', `%${word.replace(/[\\%_]/g, '\\$&')}%`)
    }
    const { data, error } = await query.returns<Movement[]>()
    return error ? null : (data as Movement[])
  }

  useEffect(() => {
    let current = true
    void read().then((found) => {
      if (!current) return // A newer search has started.
      setFailed(!found)
      if (!found) return
      setMore(found.length > PAGE)
      setRows(found.slice(0, PAGE))
    })
    return () => { current = false }
  }, [item, category, holder, search, round])

  const latest = useRef(rows)
  latest.current = rows
  const [busy, setBusy] = useState(false)
  const showMore = async () => {
    setBusy(true)
    const asked = rows!
    const found = await read(asked.at(-1)!.id)
    setBusy(false)
    if (!found) return say('Can’t load more. Try again.')
    // If the filters changed while loading, these rows belong to the old list.
    if (latest.current !== asked) return
    setRows([...asked, ...found.slice(0, PAGE)])
    setMore(found.length > PAGE)
  }
  const undo = async (m: Movement) => {
    const { error } = await supabase.rpc('reverse_movement', { movement: m.id })
    say(error ? stockError(error) : 'Undone. Both entries stay in the history.')
    setRound((n) => n + 1)
  }

  return (
    <>
      <h1>History</h1>
      <p className="soft">Every change, newest first. Nothing here can be edited or deleted.</p>
      <div className="filters">
        <input type="search" aria-label="Search history" placeholder="Search" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Everything</option>
          {lists.categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
        </select>
        <select aria-label="To or from" value={holder} onChange={(e) => setHolder(e.target.value)}>
          <option value="">Anyone</option>
          {lists.holders.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
      </div>
      {item && <p className="note">Showing one item{rows?.[0] && <>: {rows[0].item_name}</>}. <a href="#/history">Show everything</a></p>}
      {failed && <p className="err" role="alert">Can’t load the history. <button className="link" onClick={() => setRound(round + 1)}>Try again</button></p>}
      {!rows && !failed && <p className="soft" role="status">Loading…</p>}
      {rows?.length === 0 && <p className="note">Nothing found.</p>}
      <ul className="logs">
        {rows?.map((m) => <Entry key={m.id} m={m} onUndo={() => undo(m)} />)}
      </ul>
      {more && <p className="foot"><button className="btn alt" disabled={busy} onClick={() => void showMore()}>{busy ? 'Loading…' : 'Show more'}</button></p>}
      {toast}
    </>
  )
}

function Entry({ m, onUndo }: { m: Movement; onUndo: () => Promise<void> }) {
  const me = useMe()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const canUndo = !m.reversed && !m.reverses && (me.can('stock.manage') || m.logged_by === me.person.id)
  return (
    <li className="row log">
      <div className="grow">
        <div>
        <span className={m.reversed ? 'gone' : undefined}>
          <span className="name">{amount(m.quantity, m.unit)} {m.item_name}</span>
        </span>
        {(m.reversed || m.reverses) && <span className="tag">{m.reverses ? 'Undo' : 'Undone'}</span>}
        <small>{[m.theme, m.type_key, m.category_key === 'filament' ? '' : m.category_key.startsWith('c_') ? '' : m.category_key].filter(Boolean).join(' ')}</small>
        </div>
        <div>{m.from_name} → {m.to_name}{m.note && <div>“{m.note}”</div>}</div>
        <small>{when.format(new Date(m.logged_at))}, by {m.logged_by_name}</small>
      </div>
      {canUndo && (asking
        ? <button key="yes" className="btn danger" disabled={busy} onClick={async () => { setBusy(true); await onUndo(); setBusy(false); setAsking(false) }}>Yes, undo</button>
        : <button key="ask" className="btn alt" onClick={() => setAsking(true)} aria-label={`Undo ${amount(m.quantity, m.unit)} ${m.item_name}`}>Undo</button>)}
    </li>
  )
}

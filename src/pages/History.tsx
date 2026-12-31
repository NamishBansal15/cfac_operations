import { useEffect, useRef, useState } from 'react'
import { ChipFilter, ChoiceFilter, DateFilter, SearchFilter, useFilters } from '../filters.tsx'
import { REGULAR, startOfDay } from '../lib/filter.ts'
import { useMe } from '../lib/me.ts'
import { supabase, type Category, type Holder, type Movement, type ProductType } from '../lib/supabase.ts'
import { amount, stockError } from '../lib/text.ts'
import { useToast } from '../parts.tsx'
import { PhotoButton } from '../Photo.tsx'

const PAGE = 30
const when = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

type Lists = { categories: Category[]; holders: Holder[]; types: ProductType[]; themes: string[] }

export function History() {
  const filters = useFilters()
  const query = filters.params.toString()
  const item = filters.params.get('item')
  const [lists, setLists] = useState<Lists>({ categories: [], holders: [], types: [], themes: [] })
  const [rows, setRows] = useState<Movement[]>()
  const [more, setMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState(0)
  const [toast, say] = useToast()

  useEffect(() => {
    void Promise.all([
      supabase.from('categories').select('key, name, unit, low_at, printed').order('sort').returns<Category[]>(),
      supabase.from('holder_list').select('*').order('kind', { ascending: false }).order('name').returns<Holder[]>(),
      supabase.from('product_types').select('key, name').order('name').returns<ProductType[]>(),
      supabase.from('items').select('theme').neq('theme', '').order('theme').returns<{ theme: string }[]>(),
    ]).then(([categories, holders, types, items]) => setLists({
      categories: categories.data ?? [], holders: holders.data ?? [], types: types.data ?? [],
      themes: [...new Set(items.data?.map((i) => i.theme))],
    }))
  }, [])
  const read = async (before?: number) => {
    const get = (name: string) => filters.params.get(name)
    const [category, type, theme, who] = [get('category'), get('type'), get('theme'), get('who')]
    const from = startOfDay(get('from') ?? '')
    const until = startOfDay(get('to') ?? '', 1)
    let rows = supabase.from('history').select('*').order('id', { ascending: false }).limit(PAGE + 1)
    if (before) rows = rows.lt('id', before)
    if (item) rows = rows.eq('item_id', item)
    if (category) rows = rows.eq('category_key', category)
    if (type) rows = type === 'clicker' ? rows.or('type_key.eq.clicker,category_key.eq.switches') : rows.eq('type_key', type)
    if (theme) rows = theme === REGULAR ? rows.eq('theme', '').not('type_key', 'is', null) : rows.eq('theme', theme)
    if (who) rows = rows.or(`from_holder.eq.${who},to_holder.eq.${who}`)
    if (from) rows = rows.gte('logged_at', from)
    if (until) rows = rows.lt('logged_at', until)
    for (const word of (get('q') ?? '').split(/\s+/).filter(Boolean)) {
      rows = rows.ilike('search_text', `%${word.replace(/[\\%_]/g, '\\$&')}%`)
    }
    const { data, error } = await rows.returns<Movement[]>()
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
  }, [query, round])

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
      <a className="link" href="#/inventory">← Inventory</a>
      <h1>History</h1>
      <p className="soft">Every change, newest first. Nothing here can be edited or deleted.</p>
      <div className="filters">
        <SearchFilter filters={filters} label="Search history" />
        <ChoiceFilter filters={filters} name="category" label="Category" all="All categories" options={lists.categories.map((c) => [c.key, c.name])} />
        <ChoiceFilter filters={filters} name="theme" label="Theme" all="All themes" options={[[REGULAR, 'Regular'], ...lists.themes.map((t): [string, string] => [t, t])]} />
        <ChoiceFilter filters={filters} name="who" label="To or from" all="To or from anyone" options={lists.holders.map((h) => [h.id, h.name])} />
        <DateFilter filters={filters} name="from" label="From" />
        <DateFilter filters={filters} name="to" label="Until" />
      </div>
      <div className="chips">
        {lists.types.map((t) => <ChipFilter key={t.key} filters={filters} name="type" value={t.key}>{`${t.name} only`}</ChipFilter>)}
        {filters.any && <button className="link" onClick={filters.clear}>Clear filters</button>}
      </div>
      {item && <p className="note">Showing one item{rows?.[0] && <>: {rows[0].item_name}</>}.</p>}
      {failed && <p className="err" role="alert">Can’t load the history. <button className="link" onClick={() => setRound(round + 1)}>Try again</button></p>}
      {!rows && !failed && <p className="soft" role="status">Loading…</p>}
      {rows?.length === 0 && <p className="note">Nothing found.</p>}
      <ul className={rows?.length ? 'logs' : undefined}>
        {rows?.map((m) => <Entry key={m.id} m={m} onUndo={() => undo(m)} />)}
      </ul>
      {more && <p className="foot"><button className="btn alt" disabled={busy} onClick={() => void showMore()}>{busy ? 'Loading…' : 'Show more'}</button></p>}
      {toast}
    </>
  )
}

export function Entry({ m, onUndo }: { m: Movement; onUndo: () => Promise<void> }) {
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
        <div>{m.from_name} → {m.to_name}{m.note && <div>“{m.note}”</div>}{m.photo && <PhotoButton path={m.photo} />}</div>
        <small>{when.format(new Date(m.logged_at))}, by {m.logged_by_name}</small>
      </div>
      {canUndo && (asking
        ? <button key="yes" className="btn danger" disabled={busy} onClick={async () => { setBusy(true); await onUndo(); setBusy(false); setAsking(false) }}>{m.batch ? 'Yes, undo all of it' : 'Yes, undo'}</button>
        : <button key="ask" className="btn alt" onClick={() => setAsking(true)} aria-label={`Undo ${amount(m.quantity, m.unit)} ${m.item_name}`}>Undo</button>)}
    </li>
  )
}

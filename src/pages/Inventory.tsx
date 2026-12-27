import { useCallback, useEffect, useState } from 'react'
import { ItemIcon } from '../Flower.tsx'
import { ChipFilter, ChoiceFilter, SearchFilter, useFilters } from '../filters.tsx'
import { downloadCounts, downloadEverything } from '../lib/backup.ts'
import { matches, REGULAR } from '../lib/filter.ts'
import { useMe } from '../lib/me.ts'
import { readAll, supabase, type Category, type Holder, type Holding, type Item, type ProductType } from '../lib/supabase.ts'
import { amount, friendlyError, stockError } from '../lib/text.ts'
import { Dialog, useToast } from '../parts.tsx'
import { ItemForm, PersonSelect } from './ItemForm.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

type Held = { holder: Holder; quantity: number }
type Row = Item & { category: Category; held: Held[]; total: number; low: boolean; about: string; words: string }
type Data = { categories: Category[]; types: ProductType[]; holders: Holder[]; rows: Row[] }

async function readInventory(): Promise<Data> {
  const [categories, types, items, holders, holdings] = await Promise.all([
    readAll<Category>('categories', 'key, name, unit, low_at', ['sort', 'name']),
    readAll<ProductType>('product_types', 'key, name', ['name']),
    supabase.from('items').select('*').eq('active', true).order('theme').order('type_key').order('name').order('id').returns<Item[]>(),
    readAll<Holder>('holder_list', '*', ['name', 'id']),
    readAll<Holding>('holdings', '*', ['item_id', 'holder_id']),
  ])
  if (items.error) throw items.error
  const rows = items.data.map((item) => {
    const held = holdings
      .filter((h) => h.item_id === item.id)
      .map((h) => ({ holder: holders.find((x) => x.id === h.holder_id)!, quantity: h.quantity }))
      .filter((h) => h.holder)
      .sort((a, b) => b.quantity - a.quantity)
    const total = held.reduce((sum, h) => sum + h.quantity, 0)
    const about = [
      item.theme,
      types.find((t) => t.key === item.type_key)?.name,
      item.bud_color && `${item.bud_color.toLowerCase()} bud`,
      item.switch_color && `${item.switch_color.toLowerCase()} switch`,
    ].filter(Boolean).join(' · ')
    const category = categories.find((c) => c.key === item.category_key)!
    return {
      ...item, held, total, about, category,
      words: [item.name, about, category.name, item.color, item.brand, item.material, ...held.map((h) => h.holder.name)].join(' '),
      low: item.low_at !== null && total <= item.low_at,
    }
  }).sort((a, b) => categories.indexOf(a.category) - categories.indexOf(b.category))
  return { categories, types, holders, rows }
}

const fullName = (r: Row) => [r.theme, r.name, r.type_key, r.category_key === 'filament' ? '' : r.category.name.toLowerCase()].filter(Boolean).join(' ')

export function Inventory() {
  const manage = useMe().can('stock.manage')
  const [data, setData] = useState<Data>()
  const [failed, setFailed] = useState(false)
  const filters = useFilters()
  const [openId, setOpenId] = useState<string>()
  const [form, setForm] = useState<'add' | 'backup' | Row>()
  const [toast, say] = useToast()

  const load = useCallback(async () => {
    try {
      setData(await readInventory())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => void load(), [load])

  const done = (message: string) => {
    setForm(undefined)
    setOpenId(undefined)
    say(message)
    void load()
  }

  const rows = data?.rows ?? []
  const low = rows.filter((r) => r.low)
  const open = rows.find((r) => r.id === openId)
  const total = (key: string) => rows.filter((r) => r.category_key === key).reduce((sum, r) => sum + r.total, 0)
  const shown = rows.filter((r) => matches(r, filters.params))
  const choices = (values: string[]) => [...new Set(values.filter(Boolean))].sort().map((v): [string, string] => [v, v])
  const having = new Map(rows.flatMap((r) => r.held).map((h) => [h.holder.id, h.holder.name]))

  return (
    <>
      <div className="title">
        <h1>Inventory</h1>
        {manage && data && <button className="btn" onClick={() => setForm('add')}>Add item</button>}
      </div>
      {failed && <p className="err" role="alert">Can’t load the inventory. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {!data && !failed && <p className="soft" role="status">Loading…</p>}
      {data && rows.length === 0 && (
        <p className="note">Nothing here yet. {manage ? 'Press “Add item” to add the first thing.' : 'An admin can add the first thing.'}</p>
      )}
      {data && rows.length > 0 && (
        <>
          <div className="top">
            <div className="sum">
              {data.categories.slice(0, 3).map((c) => (
                <div key={c.key}><b className="num">{total(c.key).toLocaleString('en-US')}</b>{c.name}</div>
              ))}
            </div>
            {low.length > 0 && (
              <p className="low">
                Running low: {low.slice(0, 3).map((r) => `${fullName(r)}, ${amount(r.total, r.category.unit)} left`).join('; ')}
                {low.length > 3 && `; and ${low.length - 3} more`}
              </p>
            )}
          </div>
          <div className="filters">
            <SearchFilter filters={filters} label="Search inventory" />
            <ChoiceFilter filters={filters} name="category" label="Category" all="All categories"
              options={data.categories.map((c) => [c.key, c.name])} />
            <ChoiceFilter filters={filters} name="theme" label="Theme" all="All themes"
              options={[[REGULAR, 'Regular'], ...choices(rows.map((r) => r.theme))]} />
            <ChoiceFilter filters={filters} name="color" label="Color" all="All colors" options={choices(rows.map((r) => r.color))} />
            <ChoiceFilter filters={filters} name="who" label="Who has it" all="Anyone"
              options={[...having].sort((a, b) => a[1].localeCompare(b[1]))} />
          </div>
          <div className="chips">
            {data.types.map((t) => <ChipFilter key={t.key} filters={filters} name="type" value={t.key}>{`${t.name} only`}</ChipFilter>)}
            <ChipFilter filters={filters} name="low" value="1">Low</ChipFilter>
          </div>
          {filters.any && (
            <p className="found" role="status">
              Showing {shown.length} of {rows.length} items. <button className="link" onClick={filters.clear}>Clear filters</button>
            </p>
          )}
          {data.categories.map((c) => {
            const list = shown.filter((r) => r.category_key === c.key)
            return list.length === 0 ? null : (
              <section key={c.key}>
                <h2>{c.name}</h2>
                <div className="list">
                  {list.map((r) => <ItemRow key={r.id} row={r} onOpen={() => setOpenId(r.id)} />)}
                </div>
              </section>
            )
          })}
          {manage && <p className="foot"><button className="link" onClick={() => setForm('backup')}>Download backup</button></p>}
        </>
      )}
      {data && open && !form && (
        <ItemDialog row={open} holders={data.holders} onClose={() => setOpenId(undefined)} onEdit={() => setForm(open)} onDone={done} />
      )}
      {data && form && form !== 'backup' && (
        <ItemForm item={form === 'add' ? undefined : form} items={rows} {...data} onClose={() => { setForm(undefined); setOpenId(undefined) }} onDone={done} />
      )}
      {data && form === 'backup' && <BackupDialog data={data} onClose={() => setForm(undefined)} />}
      {toast}
    </>
  )
}

function ItemRow({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const { unit } = row.category
  return (
    <button className="row" onClick={onOpen}>
      <ItemIcon category={row.category_key} type={row.type_key} swatch={row.swatch} bud={row.bud_swatch} />
      <span className="grow">
        <span className="name">{row.name}</span> {row.low && <span className="tag">Low</span>}
        {row.about && <small>{row.about}</small>}
        <small>{row.held.map((h) => `${h.holder.name} ${amount(h.quantity, unit)}`).join(' · ') || 'None right now'}</small>
        {row.full_amount && <span className="bar"><i style={{ width: `${Math.min(100, (row.total / row.full_amount) * 100)}%` }} /></span>}
      </span>
      <span className="num">
        {amount(row.total, unit)}
        {row.full_amount && <small>of {amount(row.full_amount, unit)}</small>}
      </span>
    </button>
  )
}

type DialogProps = { row: Row; holders: Holder[]; onClose: () => void; onEdit: () => void; onDone: (message: string) => void }

function ItemDialog({ row, holders, onClose, onEdit, onDone }: DialogProps) {
  const me = useMe()
  const manage = me.can('stock.manage')
  const filament = row.category.unit === 'grams'
  const mine = row.held.find((h) => h.holder.person_id === me.person.id)
  const [mode, setMode] = useState<'look' | 'count' | 'add' | 'out'>('look')
  const [hiding, setHiding] = useState(false)
  const myHolder = holders.find((h) => h.person_id === me.person.id)!
  const people = holders.filter((h) => h.kind !== 'outside' && h.active)
  const withStock = row.held.map((h) => h.holder)
  // Someone who left may still have stock on record, so they stay in the list until it's sorted out.
  const countable = manage ? [...people, ...withStock.filter((h) => !h.active)] : [myHolder]

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const n = Number(form.get('amount'))
    const holder = String(form.get('holder'))
    const reason = String(form.get('note') ?? '')
    if (mode === 'count') {
      if (!manage && n > (mine?.quantity ?? 0)) return `The app says ${amount(mine?.quantity ?? 0, 'grams')} are left. Ask an admin if there’s really more.`
      const { data, error } = await supabase.rpc('set_count', { item: row.id, holder, counted: n, reason })
      if (error) return stockError(error)
      return onDone(data === 0 ? 'That count was already right.' : `${row.name} is now ${amount(n, row.category.unit)}.`)
    }
    const outside = mode === 'add' ? holders.find((h) => h.key === 'delivery')!.id : String(form.get('where'))
    const { error } = await supabase.rpc('log_movement', {
      item: row.id, amount: n, reason,
      giver: mode === 'add' ? outside : holder,
      receiver: mode === 'add' ? holder : outside,
    })
    if (error) return stockError(error)
    onDone(`${amount(n, row.category.unit)} ${row.name} ${mode === 'add' ? 'added' : 'taken out'}.`)
  })
  const hide = useSubmit(async () => {
    const { data, error } = await supabase.from('items').update({ active: false }).eq('id', row.id).select('id')
    if (error) return friendlyError(error)
    if (data.length !== 1) return 'That wasn’t saved. You may no longer be an admin.'
    onDone(`${row.name} is off the list.`)
  })

  if (mode !== 'look') {
    const title = mode === 'count' ? (filament ? 'Update amount left' : 'Fix a count') : mode === 'add' ? 'Add stock' : 'Take out'
    return (
      <Dialog title={title} onClose={onClose}>
        <form onSubmit={onSubmit}>
          <p>{fullName(row)}</p>
          <PersonSelect
            label={mode === 'add' ? 'Who has it now?' : mode === 'out' ? 'From' : 'Whose?'}
            holders={mode === 'out' ? withStock : mode === 'add' ? people : countable}
            value={(mode === 'add' || mine || !withStock[0] ? myHolder : withStock[0]).id}
          />
          {mode === 'out' && (
            <label>
              Where did it go?
              <select name="where">
                {holders.filter((h) => h.kind === 'outside' && h.can_receive && h.key !== 'correction')
                  .map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </label>
          )}
          <label>
            {mode === 'count' ? (filament ? 'Grams left, without the spool' : 'How many do they really have?') : filament ? 'Grams' : 'How many?'}
            <input name="amount" type="number" inputMode="numeric" min={mode === 'count' ? 0 : 1} max="100000" step="1" required />
          </label>
          <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
          <FormError>{error}</FormError>
          <div className="end">
            <button type="button" className="btn alt" onClick={() => setMode('look')}>Back</button>
            <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </Dialog>
    )
  }
  return (
    <Dialog title={row.name} onClose={onClose}>
      <p className="soft">{[row.category.name, row.about].filter(Boolean).join(' · ')}</p>
      <dl>
        {row.held.map((h) => (
          <div key={h.holder.id}><dt>{h.holder.name}{!h.holder.active && ' (deactivated)'}</dt><dd>{amount(h.quantity, row.category.unit)}</dd></div>
        ))}
        <div><dt>Total</dt><dd>{amount(row.total, row.category.unit)}{row.full_amount && ` of ${amount(row.full_amount, row.category.unit)}`}</dd></div>
        {row.low_at !== null && <div><dt>Low at</dt><dd>{amount(row.low_at, row.category.unit)} or less</dd></div>}
      </dl>
      <div className="stack">
        {filament && (manage || mine) && <button className="btn" onClick={() => setMode('count')}>Update amount left</button>}
        {manage && !filament && <button className="btn" onClick={() => setMode('add')}>Add stock</button>}
        {manage && row.total > 0 && <button className="btn alt" onClick={() => setMode('out')}>Take out</button>}
        {manage && !filament && <button className="btn alt" onClick={() => setMode('count')}>Fix a count</button>}
        {manage && <button className="btn alt" onClick={onEdit}>Edit item</button>}
        <a className="btn alt" href={`#/history?item=${row.id}`}>See its history</a>
        <button className="btn alt" onClick={onClose}>Close</button>
      </div>
      {manage && row.total === 0 && (
        <form className="access" onSubmit={hide.onSubmit}>
          {hiding
            ? <button key="yes" className="btn danger" disabled={hide.busy}>Yes, take {row.name} off the list</button>
            : <button key="ask" type="button" className="btn danger" onClick={() => setHiding(true)}>Take off the list</button>}
          <FormError>{hide.error}</FormError>
        </form>
      )}
    </Dialog>
  )
}

function BackupDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const { busy, error, onSubmit } = useSubmit(() => downloadEverything())
  return (
    <Dialog title="Download backup" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p>Save both files somewhere private, such as your team’s Google Drive. They include people’s names, but no emails.</p>
        <button type="button" className="btn" onClick={() => downloadCounts(data.rows)}>Counts, as a spreadsheet</button>
        <button className="btn" disabled={busy}>{busy ? 'Getting everything…' : 'Everything, for restoring'}</button>
        <FormError>{error}</FormError>
        <button type="button" className="btn alt" onClick={onClose}>Close</button>
      </form>
    </Dialog>
  )
}

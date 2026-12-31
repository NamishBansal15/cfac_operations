import { useState } from 'react'
import { ChipFilter, ChoiceFilter, SearchFilter, type Filters } from './filters.tsx'
import { ItemIcon } from './Flower.tsx'
import { HandOver } from './HandOver.tsx'
import { matches, REGULAR } from './lib/filter.ts'
import { fullName, type Data, type Row } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { supabase } from './lib/supabase.ts'
import { amount, friendlyError, stockError } from './lib/text.ts'
import { PersonSelect } from './pages/ItemForm.tsx'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'

type ListProps = { data: Data; rows: Row[]; filters: Filters; person?: boolean; onOpen: (id: string) => void }

/** Filters and the items that match, by category. On a person's page, "person" hides what only makes sense for the team. */
export function StockList({ data, rows, filters, person, onOpen }: ListProps) {
  const shown = rows.filter((r) => matches(r, filters.params))
  const choices = (values: string[]) => [...new Set(values.filter(Boolean))].sort().map((v): [string, string] => [v, v])
  const having = new Map(rows.flatMap((r) => r.held).map((h) => [h.holder.id, h.holder.name]))
  // A short list doesn't need filters.
  const filterable = !person || rows.length > 8 || filters.any
  return (
    <>
      {filterable && (
        <>
          <div className="filters">
            <SearchFilter filters={filters} label={person ? 'Search these items' : 'Search inventory'} />
            <ChoiceFilter filters={filters} name="category" label="Category" all="All categories"
              options={data.categories.map((c) => [c.key, c.name])} />
            <ChoiceFilter filters={filters} name="theme" label="Theme" all="All themes"
              options={[[REGULAR, 'Regular'], ...choices(rows.map((r) => r.theme))]} />
            <ChoiceFilter filters={filters} name="color" label="Color" all="All colors" options={choices(rows.map((r) => r.color))} />
            {!person && (
              <ChoiceFilter filters={filters} name="who" label="Who has it" all="Anyone"
                options={[...having].sort((a, b) => a[1].localeCompare(b[1]))} />
            )}
          </div>
          <div className="chips">
            {data.types.map((t) => <ChipFilter key={t.key} filters={filters} name="type" value={t.key}>{`${t.name} only`}</ChipFilter>)}
            {!person && <ChipFilter filters={filters} name="low" value="1">Low</ChipFilter>}
          </div>
        </>
      )}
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
              {list.map((r) => <ItemRow key={r.id} row={r} person={person} onOpen={() => onOpen(r.id)} />)}
            </div>
          </section>
        )
      })}
    </>
  )
}

function ItemRow({ row, person, onOpen }: { row: Row; person?: boolean; onOpen: () => void }) {
  const { unit } = row.category
  return (
    <button className="row" onClick={onOpen}>
      <ItemIcon category={row.category_key} type={row.type_key} swatch={row.swatch} bud={row.bud_swatch} />
      <span className="grow">
        <span className="name">{row.name}</span> {row.low && <span className="tag">Low</span>}
        {row.about && <small>{row.about}</small>}
        {!person && <small>{row.held.map((h) => `${h.holder.name} ${amount(h.quantity, unit)}`).join(' · ') || 'None right now'}</small>}
        {row.full_amount && <span className="bar"><i style={{ width: `${Math.min(100, (row.total / row.full_amount) * 100)}%` }} /></span>}
      </span>
      <span className="num">
        {amount(row.total, unit)}
        {row.full_amount && <small>of {amount(row.full_amount, unit)}</small>}
      </span>
    </button>
  )
}

type DialogProps = { row: Row; data: Data; onClose: () => void; onEdit?: () => void; onDone: (message: string) => void }

export function ItemDialog({ row, data, onClose, onEdit, onDone }: DialogProps) {
  const { holders } = data
  const me = useMe()
  const manage = me.can('stock.manage')
  const filament = row.category.unit === 'grams'
  const mine = row.held.find((h) => h.holder.person_id === me.person.id)
  const [mode, setMode] = useState<'look' | 'count' | 'add' | 'out' | 'give'>('look')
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
      if (filament && n > Math.max(row.full_amount!, row.total)) return `A full spool is only ${amount(row.full_amount!, 'grams')}. Weigh it without the spool itself.`
      const { data, error } = await supabase.rpc('set_count', { item: row.id, holder, counted: n, reason })
      if (error) return stockError(error)
      const off = filament ? ` That’s ${amount(Math.abs(data), 'grams')} ${data < 0 ? 'less' : 'more'} than expected.` : ''
      return onDone(data === 0 ? 'That count was already right.' : `${row.name} is now ${amount(n, row.category.unit)}.${off}`)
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

  if (mode === 'give') {
    return <HandOver data={data} from={mine || !withStock[0] ? myHolder.id : withStock[0].id} to={mine ? '' : myHolder.id} item={row.id} onClose={onClose} onDone={onDone} />
  }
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
                {holders.filter((h) => h.kind === 'outside' && h.can_receive && !['correction', 'printed', 'assembled'].includes(h.key!))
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
        {row.total > 0 && <button className="btn" onClick={() => setMode('give')}>Hand over</button>}
        {filament && (manage || mine) && <button className="btn alt" onClick={() => setMode('count')}>Update amount left</button>}
        {manage && !filament && <button className="btn alt" onClick={() => setMode('add')}>Add stock</button>}
        {manage && row.total > 0 && <button className="btn alt" onClick={() => setMode('out')}>Take out</button>}
        {manage && !filament && <button className="btn alt" onClick={() => setMode('count')}>Fix a count</button>}
        {manage && onEdit && <button className="btn alt" onClick={onEdit}>Edit item</button>}
        {manage && <a className="btn alt" href={`#/history?item=${row.id}`}>See its history</a>}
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

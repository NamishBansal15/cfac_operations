import { useState } from 'react'
import { useMe } from '../lib/me.ts'
import { supabase, type Category, type Holder, type Item, type ProductType } from '../lib/supabase.ts'
import { friendlyError, stockError } from '../lib/text.ts'
import { ColorPick, Dialog, Pick } from '../parts.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

const NEW = 'new'
/** Filament is low at 20% of a full spool. */
const lowFilament = (full: number) => Math.round(full * 0.2)

type Props = {
  item?: Item
  items: Item[]
  categories: Category[]
  types: ProductType[]
  holders: Holder[]
  onClose: () => void
  onDone: (message: string) => void
}

/** Adds an item, or edits one if `item` is given. */
export function ItemForm({ item, items, categories, types, holders, onClose, onDone }: Props) {
  const me = useMe()
  // Volunteers can only add a spool they have themselves. The database checks this too.
  const manage = me.can('stock.manage')
  const [key, setKey] = useState(item?.category_key ?? 'filament')
  const [type, setType] = useState(item?.type_key ?? types[0]?.key ?? '')
  const category = categories.find((c) => c.key === key)
  const filament = category?.unit === 'grams'
  // Flowers and buds all share one low level, so there's nothing to choose.
  const fixedLow = key === 'flowers' || key === 'buds'
  const typed = ['flowers', 'buds', 'finished'].includes(key)
  const colored = typed || key === 'switches'
  const known = (field: 'brand' | 'material' | 'theme', first: string[]) =>
    [...new Set([...first, ...items.map((i) => i[field]).filter(Boolean)])]
  const people = holders.filter((h) => (manage ? h.kind !== 'outside' && h.active : h.person_id === me.person.id))

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const text = (name: string) => String(form.get(name) ?? '').trim()
    const number = (name: string) => (text(name) === '' ? null : Number(text(name)))
    const color = text('color')
    const name = filament ? `${text('brand')} ${text('material')} ${color}` : colored ? color : text('name')
    if (!name.trim() || (filament && !(text('brand') && text('material') && color))) return 'Fill in every box.'
    const full = number('full_amount')
    const left = number('amount')
    if (filament && left !== null && left > full!) return 'The amount left can’t be more than the total.'

    const details = {
      name,
      type_key: typed ? type : null,
      theme: text('theme'),
      color,
      swatch: text('swatch') || null,
      bud_color: text('bud_color'),
      bud_swatch: text('bud_swatch') || null,
      switch_color: text('switch_color'),
      brand: text('brand'),
      material: text('material'),
      full_amount: filament ? full : null,
      low_at: filament ? lowFilament(full!) : fixedLow ? category!.low_at : number('low_at'),
    }
    if (item) {
      const { data, error } = await supabase.from('items').update(details).eq('id', item.id).select('id')
      if (error) return friendlyError(error)
      if (data.length !== 1) return 'That wasn’t saved. You may no longer be an admin.'
      return onDone(`${name} was updated.`)
    }
    const { error } = await supabase.rpc('add_item', {
      details: { ...details, ...(key === NEW ? { new_category: text('new_category') } : { category_key: key }) },
      holder: left ? text('holder') : null,
      amount: left,
    })
    if (error) return stockError(error)
    onDone(`${name} was added.`)
  })

  return (
    <Dialog title={item ? `Edit ${item.name}` : manage ? 'Add an item' : 'Add filament'} onClose={onClose}>
      <form onSubmit={onSubmit}>
        {!item && manage && (
          <label>
            What is it?
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              {categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
              <option value={NEW}>New category…</option>
            </select>
          </label>
        )}
        {key === NEW && <label>Category name<input name="new_category" maxLength={40} required /></label>}
        {filament && (
          <>
            <Pick label="Brand" name="brand" options={known('brand', ['Bambu', 'Elegoo', 'Protopasta'])} value={item?.brand} />
            <Pick label="Material" name="material" options={known('material', ['PLA', 'PETG', 'TPU'])} value={item?.material} />
          </>
        )}
        {typed && (
          <label>
            Type
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
            </select>
          </label>
        )}
        {/* The key starts these boxes fresh when the category changes. */}
        {(colored || filament) && (
          <ColorPick key={key} label={key === 'finished' ? 'Flower color' : 'Color'} name="color" shadeName="swatch" value={item?.color} shade={item?.swatch} />
        )}
        {key === 'finished' && (
          <ColorPick label="Bud color" name="bud_color" shadeName="bud_swatch" value={item?.bud_color} shade={item?.bud_swatch} />
        )}
        {key === 'finished' && type === 'clicker' && (
          <Pick label="Switch color" name="switch_color" options={['Blue', 'Red', 'Brown']} value={item?.switch_color} />
        )}
        {typed && <Pick label="Theme" name="theme" options={known('theme', ['Winter', 'Fall'])} value={item?.theme} none="Regular" />}
        {!colored && !filament && <label>Name<input name="name" defaultValue={item?.name} maxLength={80} autoComplete="off" required /></label>}

        {filament ? (
          <div className="pair">
            <label>Total grams<input name="full_amount" type="number" inputMode="numeric" min="1" max="100000" step="1" defaultValue={item?.full_amount ?? 1000} required /></label>
            {!item && <label>Grams left<input name="amount" type="number" inputMode="numeric" min={manage ? 0 : 1} max="100000" step="1" required /></label>}
          </div>
        ) : (
          <>
            {!item && <label>How many are there?<input name="amount" type="number" inputMode="numeric" min="0" max="100000" step="1" defaultValue="0" required /></label>}
            {!fixedLow && <label>
              Low when there are this many or fewer
              <input key={key} name="low_at" type="number" inputMode="numeric" min="0" max="100000" step="1" placeholder="No warning"
                defaultValue={(item ? item.low_at : category?.low_at) ?? ''} />
            </label>}
          </>
        )}
        {!item && <PersonSelect label="Who has it?" holders={people} value={people.find((h) => h.person_id === me.person.id)?.id} />}
        <FormError>{error}</FormError>
        <div className="end">
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : item ? 'Save' : 'Add'}</button>
        </div>
      </form>
    </Dialog>
  )
}

export function PersonSelect({ label, holders, value }: { label: string; holders: Holder[]; value?: string }) {
  return (
    <label>
      {label}
      <select name="holder" defaultValue={value}>
        {holders.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
      </select>
    </label>
  )
}

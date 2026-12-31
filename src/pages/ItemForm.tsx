import { useState } from 'react'
import { AlreadyQuestion, NOTHING_NEW, useAlready } from '../already.tsx'
import type { Data } from '../lib/inventory.ts'
import { useMe } from '../lib/me.ts'
import { supabase, type Holder, type Item } from '../lib/supabase.ts'
import { friendlyError, stockError } from '../lib/text.ts'
import { Choose, Dialog, Pick } from '../parts.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

const NEW = 'new'
/** Filament is low at 20% of a full spool. */
const lowFilament = (full: number) => Math.round(full * 0.2)

type Props = {
  item?: Item
  data: Data
  onClose: () => void
  onDone: (message: string) => void
}

/** Adds an item, or edits one if `item` is given. */
export function ItemForm({ item, data, onClose, onDone }: Props) {
  const { rows: items, categories, types, holders } = data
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
  const themes = [...new Set(['Winter', 'Fall', ...items.map((i) => i.theme).filter(Boolean)])]
  const already = useAlready()

  // The lists admins keep, plus whatever this item already has.
  const offered = (kind: 'part' | 'switch', own?: string) =>
    [...new Set([...data.colors.filter((c) => c.kind === kind && c.active).map((c) => c.name), ...(own ? [own] : [])])]
  const shadeOf = (kind: 'part' | 'switch', name: string) => data.colors.find((c) => c.kind === kind && c.name === name)?.swatch
  const [color, setColor] = useState(item?.color ?? '')
  const [budColor, setBudColor] = useState(item?.bud_color ?? '')
  const [switchColor, setSwitchColor] = useState(item?.switch_color ?? '')
  const colorKind = key === 'switches' ? 'switch' : 'part'

  // Each filament choice narrows the next one, and a list with a single choice picks itself.
  const [spool, setSpool] = useState({ brand: item?.brand ?? '', material: item?.material ?? '', color: item?.color ?? '' })
  const filaments = [...data.filaments.filter((f) => f.active), ...(item && filament ? [item] : [])]
  const narrow = (list: string[], chosen: string) => {
    const options = [...new Set(list)]
    return { options, value: options.includes(chosen) ? chosen : options.length === 1 ? options[0]! : '' }
  }
  const brand = narrow(filaments.map((f) => f.brand), spool.brand)
  const ofBrand = filaments.filter((f) => f.brand === brand.value)
  const material = narrow(ofBrand.map((f) => f.material), spool.material)
  const ofMaterial = ofBrand.filter((f) => f.material === material.value)
  const shade = narrow(ofMaterial.map((f) => f.color), spool.color)
  const people = holders.filter((h) => (manage ? h.kind !== 'outside' && h.active : h.person_id === me.person.id))

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const text = (name: string) => String(form.get(name) ?? '').trim()
    const number = (name: string) => (text(name) === '' ? null : Number(text(name)))
    const name = filament ? `${brand.value} ${material.value} ${shade.value}` : colored ? color : text('name')
    if (!name || (filament && !shade.value)) return 'Fill in every box.'
    const full = number('full_amount')
    const left = number('amount')
    if (filament && left !== null && left > full!) return 'The amount left can’t be more than the total.'

    const details = {
      name,
      type_key: typed ? type : null,
      theme: text('theme'),
      color: filament ? shade.value : colored ? color : '',
      swatch: (filament ? ofMaterial.find((f) => f.color === shade.value)?.swatch : colored ? shadeOf(colorKind, color) : null) ?? item?.swatch ?? null,
      bud_color: key === 'finished' ? budColor : '',
      bud_swatch: key === 'finished' ? shadeOf('part', budColor) ?? item?.bud_swatch ?? null : null,
      switch_color: key === 'finished' && type === 'clicker' ? switchColor : '',
      brand: filament ? brand.value : '',
      material: filament ? material.value : '',
      full_amount: filament ? full : null,
      low_at: filament ? lowFilament(full!) : fixedLow ? category!.low_at : number('low_at'),
    }
    if (item) {
      const { data, error } = await supabase.from('items').update(details).eq('id', item.id).select('id')
      if (error) return friendlyError(error)
      if (data.length !== 1) return 'That wasn’t saved. You may no longer be an admin.'
      return onDone(`${name} was updated.`)
    }
    // An admin may have already added this spool for them.
    if (filament && left) {
      const skip = await already.check({ data, to: text('holder'), me: me.person.id, spool: name })
      if (!skip) return
      if (skip.size) return onDone(NOTHING_NEW)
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
      <form onSubmit={onSubmit} onChange={already.forget}>
        {!item && manage && (
          <label>
            What is it?
            <select value={key} onChange={(e) => { setKey(e.target.value); setColor('') }}>
              {categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
              <option value={NEW}>New category…</option>
            </select>
          </label>
        )}
        {key === NEW && <label>Category name<input name="new_category" maxLength={40} required /></label>}
        {filament && (
          <>
            <Choose label="Brand" name="brand" {...brand} onPick={(v) => setSpool({ ...spool, brand: v })} />
            {brand.value && <Choose label="Material" name="material" {...material} onPick={(v) => setSpool({ ...spool, material: v })} />}
            {material.value && <Choose label="Color" name="color" {...shade} onPick={(v) => setSpool({ ...spool, color: v })} />}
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
        {colored && (
          <Choose label={key === 'finished' ? 'Flower color' : 'Color'} name="color" options={offered(colorKind, item?.color)} value={color} onPick={setColor} />
        )}
        {key === 'finished' && <Choose label="Bud color" name="bud_color" options={offered('part', item?.bud_color)} value={budColor} onPick={setBudColor} />}
        {key === 'finished' && type === 'clicker' && (
          <Choose label="Switch color" name="switch_color" options={offered('switch', item?.switch_color)} value={switchColor} onPick={setSwitchColor} />
        )}
        {(colored || filament) && (
          <p className="soft">Not on the list? {manage ? <a href="#/options">Change the choices</a> : 'Ask an admin to add it.'}</p>
        )}
        {typed && <Pick label="Theme" name="theme" options={themes} value={item?.theme} none="Regular" />}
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
        {already.found.length > 0 ? <AlreadyQuestion already={already} who={manage ? 'them' : 'you'} busy={busy} /> : (
          <div className="end">
            <button className="btn" disabled={busy}>{busy ? 'Saving…' : item ? 'Save' : 'Add'}</button>
          </div>
        )}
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

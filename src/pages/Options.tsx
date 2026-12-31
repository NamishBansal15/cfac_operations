import { useCallback, useEffect, useState } from 'react'
import { readColors, readFilaments, readSizes } from '../lib/inventory.ts'
import type { PartSize } from '../lib/make.ts'
import { supabase, type Color, type Filament } from '../lib/supabase.ts'
import { counted, friendlyError } from '../lib/text.ts'
import { Dialog, useToast } from '../parts.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

type Kind = Color['kind'] | 'filament'
type Option = Partial<Color> & Partial<Filament>
const nameOf = (o: Option) => o.name ?? `${o.brand} ${o.material} ${o.color}`

const partName = (s: PartSize) => `${s.type_key[0]!.toUpperCase()}${s.type_key.slice(1)} ${counted(1, s.category_key).slice(2)}`

/** Which colors and filaments the forms offer. Only for people who manage stock. */
export function Options() {
  const [lists, setLists] = useState<{ colors: Color[]; filaments: Filament[]; sizes: PartSize[] }>()
  const [size, setSize] = useState<PartSize>()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<{ kind: Kind; option?: Option }>()
  const [toast, say] = useToast()
  const load = useCallback(async () => {
    try {
      const [colors, filaments, sizes] = await Promise.all([readColors(), readFilaments(), readSizes()])
      setLists({ colors, filaments, sizes })
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => void load(), [load])

  const all = (kind: Kind): Option[] => (kind === 'filament' ? lists!.filaments : lists!.colors.filter((c) => c.kind === kind))
  const section = (kind: Kind, title: string, button: string) => {
    const shown = all(kind).filter((o) => o.active)
    return (
      <section key={kind}>
        <h2>{title}</h2>
        <div className="list">
          {shown.map((o) => (
            <button key={o.id} className="row" aria-label={`Edit ${nameOf(o)}`} onClick={() => setOpen({ kind, option: o })}>
              <span className="dot" style={{ background: o.swatch }} />
              <span className="grow"><span className="name">{nameOf(o)}</span></span>
              <span className="link" aria-hidden="true">Edit</span>
            </button>
          ))}
        </div>
        {shown.length === 0 && <p className="soft">Nothing yet.</p>}
        <button className="btn alt" onClick={() => setOpen({ kind })}>{button}</button>
      </section>
    )
  }
  return (
    <>
      <a className="link" href="#/inventory">← Inventory</a>
      <h1>Colors and filament</h1>
      <p>These are the choices everyone sees when they add something. Tap one to rename or remove it.</p>
      {failed && <p className="err" role="alert">Can’t load the choices. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {!lists && !failed && <p className="soft" role="status">Loading…</p>}
      {lists && (
        <>
          {section('part', 'Flowers and buds', 'Add a color')}
          {section('filament', 'Filament', 'Add a filament')}
          {section('switch', 'Switches', 'Add a switch color')}
          <section>
            <h2>Grams and print time</h2>
            <p className="soft">For one part, from your slicer. Once the grams are in, printing takes filament off people’s spools.</p>
            <div className="list">
              {lists.sizes.map((s) => (
                <button key={partName(s)} className="row" aria-label={`Edit ${partName(s)}`} onClick={() => setSize(s)}>
                  <span className="grow"><span className="name">{partName(s)}</span><small>{s.grams ? `${s.grams} g` : 'No grams yet'} · {s.minutes ? `${s.minutes} min` : 'no time yet'}</small></span>
                  <span className="link" aria-hidden="true">Edit</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
      {open && lists && (
        <OptionForm {...open} all={all(open.kind)} brands={[...new Set(lists.filaments.map((f) => f.brand))]} onClose={() => setOpen(undefined)}
          onDone={(message) => { setOpen(undefined); say(message); void load() }} />
      )}
      {size && <SizeForm size={size} onClose={() => setSize(undefined)} onDone={(message) => { setSize(undefined); say(message); void load() }} />}
      {toast}
    </>
  )
}

type FormProps = { kind: Kind; option?: Option; all: Option[]; brands: string[]; onClose: () => void; onDone: (message: string) => void }

function OptionForm({ kind, option, all, brands, onClose, onDone }: FormProps) {
  const filament = kind === 'filament'
  const table = filament ? 'filaments' : 'colors'
  const [removing, setRemoving] = useState(false)
  const update = async (id: string, change: object) => {
    const { data, error } = await supabase.from(table).update(change).eq('id', id).select('id')
    if (error) return friendlyError(error)
    return data.length === 1 ? '' : 'That wasn’t saved. You may no longer be an admin.'
  }
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const text = (name: string) => String(form.get(name)).trim().replace(/\s+/g, ' ')
    const words = filament ? { brand: text('brand'), material: text('material'), color: text('color') } : { name: text('name') }
    if (Object.values(words).some((w) => !w)) return 'Fill in every box.'
    const details = { ...words, swatch: text('swatch') }
    const twin = all.find((o) => o.id !== option?.id && nameOf(o).toLowerCase() === nameOf(words).toLowerCase())
    if (option) {
      if (twin) return twin.active ? 'That’s already on the list.' : 'That was removed before. Add it back with the Add button instead.'
      return (await update(option.id!, details)) || onDone(`${nameOf(words)} was saved.`)
    }
    if (twin?.active) return 'That’s already on the list.'
    if (twin) return (await update(twin.id!, { ...details, active: true })) || onDone(`${nameOf(words)} is back on the list.`)
    const { error } = filament
      ? await supabase.from('filaments').insert(details as Pick<Filament, 'brand' | 'material' | 'color' | 'swatch'>)
      : await supabase.from('colors').insert({ ...details, kind } as Pick<Color, 'kind' | 'name' | 'swatch'>)
    return error ? friendlyError(error) : onDone(`${nameOf(words)} was added.`)
  })
  const remove = useSubmit(async () => (await update(option!.id!, { active: false })) || onDone(`${nameOf(option!)} was removed.`))

  return (
    <Dialog title={option ? `Edit ${nameOf(option)}` : filament ? 'Add a filament' : kind === 'switch' ? 'Add a switch color' : 'Add a color'} onClose={onClose}>
      <form onSubmit={onSubmit}>
        {filament ? (
          <>
            <label>Brand<input name="brand" list="brands" maxLength={25} defaultValue={option?.brand} autoComplete="off" required /></label>
            <datalist id="brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
            <label>Material<input name="material" maxLength={15} defaultValue={option?.material ?? 'PLA'} autoComplete="off" required /></label>
            <label>Color<input name="color" maxLength={35} defaultValue={option?.color} autoComplete="off" required /></label>
          </>
        ) : <label>Name<input name="name" maxLength={40} defaultValue={option?.name} autoComplete="off" required /></label>}
        <label>Shade in the pictures<input type="color" name="swatch" defaultValue={option?.swatch ?? '#cccccc'} /></label>
        {option && <p className="soft">Renaming this also renames everything you have in it.</p>}
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : option ? 'Save' : 'Add'}</button></div>
      </form>
      {option && (
        <form className="access" onSubmit={remove.onSubmit}>
          <p className="soft">Removing it only takes it out of the choices. Anything you already have stays.</p>
          {removing
            ? <button key="yes" className="btn danger" disabled={remove.busy}>Yes, remove {nameOf(option)}</button>
            : <button key="ask" type="button" className="btn danger" onClick={() => setRemoving(true)}>Remove</button>}
          <FormError>{remove.error}</FormError>
        </form>
      )}
    </Dialog>
  )
}

function SizeForm({ size, onClose, onDone }: { size: PartSize; onClose: () => void; onDone: (message: string) => void }) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const number = (name: string) => (form.get(name) === '' ? null : Number(form.get(name)))
    const { data, error } = await supabase.from('part_sizes').update({ grams: number('grams'), minutes: number('minutes') })
      .eq('category_key', size.category_key).eq('type_key', size.type_key).select('type_key')
    if (error) return friendlyError(error)
    return data.length === 1 ? onDone(`${partName(size)} was saved.`) : 'That wasn’t saved. You may no longer be an admin.'
  })
  return (
    <Dialog title={partName(size)} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <label>Grams for one<input name="grams" type="number" inputMode="decimal" min="0.01" max="1000" step="0.01" defaultValue={size.grams ?? ''} /></label>
        <label>Minutes to print one<input name="minutes" type="number" inputMode="decimal" min="0.1" max="10000" step="0.1" defaultValue={size.minutes ?? ''} /></label>
        <p className="soft">If your slicer shows a whole plate, divide by how many are on it. This only changes prints logged from now on.</p>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Dialog>
  )
}

import { useState } from 'react'
import { fullName, type Data } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { supabase } from './lib/supabase.ts'
import { counted, stockError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'
import { asThings, pickedFrom, PickList, type Chosen } from './PickList.tsx'

type Props = {
  data: Data
  kind: 'printed' | 'delivery'
  /** Opens the form for a new filament spool instead. */
  onSpool: () => void
  onClose: () => void
  onDone: (message: string) => void
}

/** Logs things you printed or received. They go to you. */
export function NewStock({ data, kind, onSpool, onClose, onDone }: Props) {
  const me = useMe()
  const printed = kind === 'printed'
  const [chosen, setChosen] = useState<Chosen>({})
  // One ID for this entry, so trying again after a bad connection can't save it twice.
  const [request] = useState(() => crypto.randomUUID())
  const rows = data.rows.filter((r) => r.category.unit === 'pieces' && r.category_key !== 'finished' && r.category.printed === printed)
  const picked = pickedFrom(rows, chosen)
  const pieces = picked.reduce((sum, r) => sum + (Number(chosen[r.id]) || 0), 0)

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    for (const r of picked) {
      const n = Number(chosen[r.id])
      if (!Number.isInteger(n) || n < 1 || n > 100000) return `Enter a whole number for ${fullName(r)}.`
    }
    const { error } = await supabase.rpc('log_new_stock', {
      request, source: kind, reason: String(form.get('note')), things: asThings(picked, chosen),
      holder: data.holders.find((h) => h.person_id === me.person.id)!.id,
    })
    if (error) return error.code ? stockError(error) : 'The connection dropped. Press the button again, and it won’t be counted twice.'
    onDone(`${counted(pieces, 'pieces')} added to your stuff.`)
  })

  return (
    <Dialog title={printed ? 'I printed something' : 'I received something'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        {!printed && <button type="button" className="btn alt" onClick={onSpool}>It’s a filament spool</button>}
        {rows.length > 0
          ? <PickList rows={rows} types={data.types} chosen={chosen} onChange={(id, value) => setChosen((now) => ({ ...now, [id]: value }))} />
          : <p className="note">There’s nothing to choose from yet.</p>}
        <p className="soft">Not on the list? {me.can('stock.manage') ? 'Add it on the Inventory page first.' : 'Ask an admin to add it.'}</p>
        <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button className="btn" disabled={busy || picked.length === 0}>{busy ? 'Saving…' : pieces > 0 ? `Add ${counted(pieces, 'pieces')}` : 'Add'}</button>
        </div>
      </form>
    </Dialog>
  )
}

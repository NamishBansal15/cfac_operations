import { useEffect, useState } from 'react'
import { fullName, heldBy, type Data } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { sendPhoto, shrink } from './lib/photo.ts'
import { supabase } from './lib/supabase.ts'
import { amount, savingError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'
import { asThings, pickedFrom, PickList, type Chosen } from './PickList.tsx'

type Props = { data: Data; onClose: () => void; onDone: (message: string) => void }

/** Takes failed prints and broken parts off your stuff, with a photo. */
export function Problem({ data, onClose, onDone }: Props) {
  const me = useMe()
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const [why, setWhy] = useState<'print' | 'broken'>('print')
  const [spool, setSpool] = useState('')
  const [grams, setGrams] = useState('')
  const [chosen, setChosen] = useState<Chosen>({})
  const [photo, setPhoto] = useState<{ path: string; blob: Blob; preview: string }>()
  const [photoError, setPhotoError] = useState('')
  const [request] = useState(() => crypto.randomUUID())
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.preview) }, [photo])

  const rows = heldBy(data.rows, mine)
  const spools = rows.filter((r) => r.category.unit === 'grams')
  const pieces = rows.filter((r) => r.category.unit === 'pieces')
  const used = spools.find((s) => s.id === spool) ?? (spools.length === 1 ? spools[0] : undefined)
  const picked = pickedFrom(pieces, chosen)

  const take = async (file: File | undefined) => {
    if (!file) return
    setPhotoError('')
    try {
      const blob = await shrink(file)
      setPhoto({ blob, path: `${me.person.user_id}/${crypto.randomUUID()}.jpg`, preview: URL.createObjectURL(blob) })
    } catch {
      setPhotoError('That file can’t be read as a photo. Try taking a new one.')
    }
  }
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    let things
    if (why === 'print') {
      const n = Number(grams)
      if (!used) return 'Choose the spool.'
      if (!Number.isInteger(n) || n < 1) return 'Enter the wasted grams as a whole number.'
      if (n > used.total) return `That spool only has ${amount(used.total, 'grams')} left.`
      things = [{ item: used.id, quantity: n }]
    } else {
      if (picked.length === 0) return 'Choose what broke.'
      for (const r of picked) {
        const n = Number(chosen[r.id])
        if (!Number.isInteger(n) || n < 1) return `Enter a whole number for ${fullName(r)}.`
        if (n > r.total) return `You only have ${r.total} of ${fullName(r)}.`
      }
      things = asThings(picked, chosen)
    }
    if (!photo) return 'Add a photo first.'
    if (!(await sendPhoto(photo.path, photo.blob))) return 'The photo didn’t send. Check your connection and try again.'
    const { error } = await supabase.rpc('log_problem', { request, holder: mine, why, things, picture: photo.path, reason: String(form.get('note')) })
    if (error) return savingError(error)
    onDone('Logged, and taken off your stuff.')
  })

  return (
    <Dialog title="Something went wrong" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <div className="chips">
          <button type="button" className="chip" aria-pressed={why === 'print'} onClick={() => setWhy('print')}>Failed print</button>
          <button type="button" className="chip" aria-pressed={why === 'broken'} onClick={() => setWhy('broken')}>Stuck or broken part</button>
        </div>
        {why === 'print' ? (spools.length === 0 ? <p className="note">You don’t have any spools, so there’s no filament to take off.</p> : (
          <>
            <label>
              Which spool?
              <select value={used?.id ?? ''} onChange={(e) => setSpool(e.target.value)}>
                <option value="" disabled>Choose…</option>
                {spools.map((s) => <option key={s.id} value={s.id}>{`${s.name}, ${amount(s.total, 'grams')} left`}</option>)}
              </select>
            </label>
            <label>
              Grams wasted
              <input type="number" inputMode="numeric" min="1" step="1" value={grams} onChange={(e) => setGrams(e.target.value)} />
            </label>
            <p className="soft">Weigh the failed print, or check your slicer. Parts you already logged as printed go under “Stuck or broken part”.</p>
          </>
        )) : pieces.length === 0 ? <p className="note">You don’t have any parts right now.</p>
          : <PickList rows={pieces} types={data.types} chosen={chosen} limited onChange={(id, value) => setChosen((now) => ({ ...now, [id]: value }))} />}
        <label>
          {photo ? 'Change the photo' : 'Add a photo'}
          <input type="file" accept="image/*" onChange={(e) => void take(e.target.files?.[0])} />
        </label>
        {photo && <img className="photo" src={photo.preview} alt="The photo you added" />}
        <FormError>{photoError}</FormError>
        <label>What happened? (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Log it'}</button></div>
      </form>
    </Dialog>
  )
}

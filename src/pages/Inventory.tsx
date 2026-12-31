import { useState } from 'react'
import { useFilters } from '../filters.tsx'
import { downloadCounts, downloadEverything } from '../lib/backup.ts'
import { fullName, useInventory, type Data, type Row } from '../lib/inventory.ts'
import { amount, weight } from '../lib/text.ts'
import { Dialog, useToast } from '../parts.tsx'
import { ItemDialog, StockList } from '../stock.tsx'
import { ItemForm } from './ItemForm.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

/** Everything the team has. For people who manage stock; others start on Home. */
export function Inventory() {
  const { data, failed, load } = useInventory()
  const filters = useFilters()
  const [openId, setOpenId] = useState<string>()
  const [form, setForm] = useState<'add' | 'backup' | Row>()
  const [toast, say] = useToast()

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
  return (
    <>
      <div className="title">
        <h1>Inventory</h1>
        {data && (
          <div className="end">
            <a className="btn alt" href="#/history">History</a>
            <a className="btn alt" href="#/checks">Checks</a>
            <a className="btn alt" href="#/options">Colors and settings</a>
            <button className="btn" onClick={() => setForm('add')}>Add item</button>
          </div>
        )}
      </div>
      {failed && <p className="err" role="alert">Can’t load the inventory. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {!data && !failed && <p className="soft" role="status">Loading…</p>}
      {data && rows.length === 0 && (
        <p className="note">Nothing here yet. Press “Add item” to add the first thing.</p>
      )}
      {data && rows.length > 0 && (
        <>
          <div className="top">
            <div className="sum">
              {data.categories.slice(0, 5).map((c) => (
                <div key={c.key}><b className="num">{c.unit === 'grams' ? weight(total(c.key)) : total(c.key).toLocaleString('en-US')}</b>{c.name}</div>
              ))}
            </div>
            {low.length > 0 && (
              <p className="low">
                Running low: {low.slice(0, 3).map((r) => `${fullName(r)}, ${amount(r.total, r.category.unit)} left`).join('; ')}
                {low.length > 3 && `; and ${low.length - 3} more`}
              </p>
            )}
          </div>
          <StockList data={data} rows={rows} filters={filters} onOpen={setOpenId} />
          <p className="foot"><button className="link" onClick={() => setForm('backup')}>Download backup</button></p>
        </>
      )}
      {data && open && !form && (
        <ItemDialog row={open} data={data} onClose={() => setOpenId(undefined)} onEdit={() => setForm(open)} onDone={done} />
      )}
      {data && form && form !== 'backup' && (
        <ItemForm item={form === 'add' ? undefined : form} data={data} onClose={() => { setForm(undefined); setOpenId(undefined) }} onDone={done} />
      )}
      {data && form === 'backup' && <BackupDialog data={data} onClose={() => setForm(undefined)} />}
      {toast}
    </>
  )
}

function BackupDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const { busy, error, onSubmit } = useSubmit(() => downloadEverything())
  return (
    <Dialog title="Download backup" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p>Save both files somewhere private, such as your team’s Google Drive. They include people’s names, but no emails. Photos, print files and quiz answers aren’t included. The second file includes sales.</p>
        <button type="button" className="btn" onClick={() => downloadCounts(data.rows)}>Counts, as a spreadsheet</button>
        <button className="btn" disabled={busy}>{busy ? 'Getting everything…' : 'Everything, for restoring'}</button>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}

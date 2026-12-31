import { useState } from 'react'
import { HandOver } from './HandOver.tsx'
import type { Data } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { NewStock } from './NewStock.tsx'
import { ItemForm } from './pages/ItemForm.tsx'
import { Dialog } from './parts.tsx'

type Props = { data: Data; onClose: () => void; onDone: (message: string) => void }

/** One place to log anything you got. It asks where it came from, then opens the right form. */
export function GotSomething({ data, onClose, onDone }: Props) {
  const me = useMe()
  const [from, setFrom] = useState<'team' | 'new' | 'spool'>()
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const shared = { data, onClose, onDone }
  if (from === 'team') return <HandOver {...shared} from="" to={mine} side="got" />
  if (from === 'new') return <NewStock {...shared} kind="delivery" onSpool={() => setFrom('spool')} />
  if (from === 'spool') return <ItemForm {...shared} />
  return (
    <Dialog title="I got something" onClose={onClose}>
      <div className="stack">
        <p>Where did it come from?</p>
        <button className="tile" onClick={() => setFrom('team')}><b>Someone on the team</b>A volunteer or an admin gave it to you</button>
        <button className="tile" onClick={() => setFrom('new')}><b>It’s brand new</b>Bought, shipped or donated to us</button>
        <p className="soft">Not sure if it’s already logged? Go ahead. The app checks before it counts anything twice.</p>
      </div>
    </Dialog>
  )
}

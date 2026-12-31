import { useEffect, useRef, useState } from 'react'
import type { Data } from './lib/inventory.ts'
import { supabase, type Movement } from './lib/supabase.ts'
import { amount } from './lib/text.ts'

type Look = {
  data: Data
  /** The person who is getting things, and who is logging it. */
  to: string
  me: string
  /** Only look at what came from this person or arrived new. Leave out to look at everyone. */
  from?: string
  items?: string[]
  /** For spools, which are each their own item: the name to look for. */
  spool?: string
}

/** What someone else already logged for this person in the last two weeks, so it isn't counted twice. */
async function findAlready({ data, to, me, from, items, spool }: Look): Promise<Movement[]> {
  const givers = data.holders.filter((h) => h.id !== to && (h.key === 'delivery' || (from ? h.id === from : h.kind !== 'outside')))
  let query = supabase.from('history').select('*').eq('to_holder', to).neq('logged_by', me).eq('reversed', false).is('reverses', null)
    .in('from_holder', givers.map((h) => h.id)).gte('logged_at', new Date(Date.now() - 14 * 86_400_000).toISOString())
  query = spool ? query.eq('category_key', 'filament').eq('item_name', spool) : query.in('item_id', items ?? [])
  const { data: rows, error } = await query.order('id', { ascending: false }).limit(20).returns<Movement[]>()
  if (error) throw error
  return rows as Movement[]
}

/** Asks "is this the same one?" before saving something that may already be logged. */
export function useAlready() {
  const [found, setFound] = useState<Movement[]>([])
  const answer = useRef<'same' | 'extra' | ''>('')
  return {
    found,
    forget: () => setFound([]),
    answer: (a: 'same' | 'extra') => { answer.current = a },
    /** Returns the item IDs to leave out, or nothing if the person has to answer first. */
    check: async (look: Look): Promise<Set<string> | undefined> => {
      const given = answer.current
      answer.current = ''
      if (given) return new Set(given === 'same' ? found.map((m) => m.item_id) : [])
      const now = await findAlready(look)
      setFound(now)
      return now.length ? undefined : new Set()
    },
  }
}

/** The question, with its two answers. Goes in place of the form's Save button. */
export function AlreadyQuestion({ already, who, busy }: { already: ReturnType<typeof useAlready>; who: string; busy: boolean }) {
  // On a phone, the question would otherwise appear below what's visible.
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'end' }) }, [])
  return (
    <div className="stack" role="alert" ref={box}>
      <div className="note">
        <b>Is this the same one?</b>
        {already.found.map((m) => (
          <p key={m.id}>
            {m.logged_by_name} already logged {who} getting {amount(m.quantity, m.unit)}{' '}
            {[m.item_name, m.type_key, m.category_key === 'filament' ? '' : m.category_key].filter(Boolean).join(' ')}{' '}
            on {new Date(m.logged_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.
          </p>
        ))}
      </div>
      <button className="btn" disabled={busy} onClick={() => already.answer('same')}>Yes, don’t count it again</button>
      <button className="btn alt" disabled={busy} onClick={() => already.answer('extra')}>No, this is extra</button>
    </div>
  )
}

export const NOTHING_NEW = 'Nothing was added, because it was already counted.'

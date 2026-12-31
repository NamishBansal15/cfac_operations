import type { PartSize } from './make.ts'

// Picks who should make something. It's ordinary code, so the same facts always give the same answer.

type Part = { id: string; name: string; color: string; category_key: string; type_key: string | null; held: { quantity: number; holder: { person_id: string | null } }[] }
type Spool = { color: string; held: Part['held'] }
export type OpenTask = { person_id: string; left: number; quantity: number; print_minutes: number; hand_minutes: number; parts: string[] }
export type Helper = { id: string; name: string; print_hours: number | null; printer: boolean }
export type Facts = {
  /** The flower, the bud and, for clickers, the switch. */
  parts: Part[]
  printed: (category: string) => boolean
  spools: Spool[]
  sizes: PartSize[]
  helpers: Helper[]
  /** Unfinished tasks. They already claim parts and time. */
  open: OpenTask[]
  settings: Record<string, number>
  /** Days as 2027-01-31. */
  today: string
  needed?: string | undefined
}
export type Share = { person: string; quantity: number; due_on: string; print_minutes: number; hand_minutes: number; why: string }
export type Plan = { shares: Share[]; /** How many nobody can make yet. */ left: number; short: string[]; /** Some print times aren't filled in, so days are a guess. */ guess: boolean }

export const addDays = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
const has = (held: Part['held'], person: string) => held.filter((h) => h.holder.person_id === person).reduce((sum, h) => sum + h.quantity, 0)

/** What one person would need to do to make this many, or null if they can't. */
function share(facts: Facts, helper: Helper, quantity: number): Share | null {
  const { settings } = facts
  const theirs = facts.open.filter((t) => t.person_id === helper.id)
  let print = 0
  const grams = new Map<string, number>()
  let printing = 0
  for (const part of facts.parts) {
    const claimed = theirs.filter((t) => t.parts.includes(part.id)).reduce((sum, t) => sum + t.left, 0)
    const lacking = Math.max(quantity - Math.max(has(part.held, helper.id) - claimed, 0), 0)
    if (lacking === 0) continue
    if (!helper.printer || !facts.printed(part.category_key)) return null
    const size = facts.sizes.find((s) => s.category_key === part.category_key && s.type_key === part.type_key)
    const color = (part.color || part.name).toLowerCase()
    grams.set(color, (grams.get(color) ?? 0) + lacking * Number(size?.grams ?? 0))
    print += lacking * Number(size?.minutes ?? 0)
    printing += lacking
  }
  for (const [color, need] of grams) {
    const left = facts.spools.filter((s) => s.color.toLowerCase() === color).reduce((sum, s) => sum + has(s.held, helper.id), 0)
    if (left <= 0 || left < need) return null
  }
  const hand = quantity * settings.assembly_minutes!
  const days = (minutes: number, hours: number) => Math.ceil(minutes / (Math.max(hours, 0.5) * 60))
  const queue = (key: 'print_minutes' | 'hand_minutes') => theirs.reduce((sum, t) => sum + t[key] * t.left / t.quantity, 0)
  const wait = days(queue('print_minutes') + print, helper.print_hours ?? settings.print_hours!) + days(queue('hand_minutes') + hand, settings.assembly_hours!)
  return {
    person: helper.id, quantity, print_minutes: Math.round(print), hand_minutes: Math.round(hand),
    due_on: addDays(facts.today, Math.max(wait, 1) + Math.ceil(settings.buffer_days!)),
    why: printing === 0 ? 'Has all the parts' : `Can print the ${printing} parts they’re missing`,
  }
}

/** The most this person can make, up to a limit, by a day if one is given. More pieces never get easier, so halving finds it. */
function most(facts: Facts, helper: Helper, limit: number, by?: string): Share | null {
  let best: Share | null = null
  for (let low = 1, high = limit; low <= high;) {
    const middle = Math.ceil((low + high) / 2)
    const found = share(facts, helper, middle)
    if (found && (!by || found.due_on <= by)) { best = found; low = middle + 1 } else high = middle - 1
  }
  return best
}

/** One person if anyone can do it all, whoever finishes first. Otherwise as few people as possible. */
export function plan(facts: Facts, quantity: number): Plan {
  const attempt = (by?: string) => {
    const shares: Share[] = []
    let left = quantity
    while (left > 0) {
      const free = facts.helpers.filter((h) => !shares.some((s) => s.person === h.id))
      const name = (s: Share) => facts.helpers.find((h) => h.id === s.person)!.name
      const [best] = free.map((h) => most(facts, h, left, by)).filter((s) => s !== null)
        .sort((a, b) => b.quantity - a.quantity || a.due_on.localeCompare(b.due_on) || a.print_minutes - b.print_minutes || name(a).localeCompare(name(b)))
      if (!best) break
      shares.push(best)
      left -= best.quantity
    }
    return { shares, left }
  }
  // If it can't all be ready in time, plan it anyway. The screen shows which dates are late.
  let result = attempt(facts.needed)
  if (result.left > 0 && facts.needed) result = attempt()
  const short = result.left === 0 ? [] : facts.parts.flatMap((part) => {
    const total = part.held.reduce((sum, h) => sum + h.quantity, 0)
    return total < quantity ? [`${quantity - total} more ${part.name} ${part.category_key}`] : []
  })
  const guess = facts.parts.some((p) => facts.printed(p.category_key) && !facts.sizes.find((s) => s.category_key === p.category_key && s.type_key === p.type_key)?.minutes)
  return { ...result, short, guess }
}

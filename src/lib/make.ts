import type { Row } from './inventory.ts'

export type RecipePart = { type_key: string; category_key: string; quantity: number }
export type PartSize = { category_key: string; type_key: string; grams: number | null; minutes: number | null }
type Printed = { row: Pick<Row, 'id' | 'color' | 'name' | 'category_key' | 'type_key'>; quantity: number }

/** Parts that came off the same filament, with the grams they took, or null if an admin hasn't filled that in. */
export type PrintJob = { key: string; color: string; things: { item: string; quantity: number }[]; grams: number | null }

export function printJobs(printed: Printed[], sizes: PartSize[]): PrintJob[] {
  const jobs = new Map<string, PrintJob & { exact: number }>()
  for (const { row, quantity } of printed) {
    const color = row.color || row.name
    const job = jobs.get(color.toLowerCase()) ?? { key: color.toLowerCase(), color, things: [], grams: null, exact: 0 }
    const each = sizes.find((s) => s.category_key === row.category_key && s.type_key === row.type_key)?.grams
    job.things.push({ item: row.id, quantity })
    if (each) {
      job.exact += Number(each) * quantity
      job.grams = Math.max(Math.round(job.exact), 1) // The database rounds the same way.
    }
    jobs.set(job.key, job)
  }
  return [...jobs.values()].map(({ exact: _, ...job }) => job)
}

/** How many grams each job still lacks after using its spools in order. The database works it out again. */
export function shortages(jobs: PrintJob[], spools: Record<string, string[]>, left: Record<string, number>): Record<string, number> {
  const remaining = { ...left }
  return Object.fromEntries(jobs.map((job) => {
    let need = job.grams ?? 0
    for (const id of spools[job.key] ?? []) {
      const take = Math.min(need, remaining[id] ?? 0)
      remaining[id] = (remaining[id] ?? 0) - take
      need -= take
    }
    return [job.key, need]
  }))
}

export type CanMake = { type: string; count: number; now: number; parts: { category: string; have: number }[]; shortest: string }

/** How many of each type the team's parts allow: all together, and without handing anything over. */
export function canMake(rows: Pick<Row, 'category_key' | 'type_key' | 'held'>[], recipe: RecipePart[]): CanMake[] {
  return [...new Set(recipe.map((r) => r.type_key))].map((type) => {
    const needs = recipe.filter((r) => r.type_key === type)
    const has = (category: string, holder?: string) => rows
      .filter((r) => r.category_key === category && (r.type_key === type || r.type_key === null))
      .flatMap((r) => r.held).filter((h) => !holder || h.holder.id === holder).reduce((sum, h) => sum + h.quantity, 0)
    const enough = (holder?: string) => Math.min(...needs.map((n) => Math.floor(has(n.category_key, holder) / n.quantity)))
    const parts = needs.map((n) => ({ category: n.category_key, have: has(n.category_key) }))
    const holders = new Set(rows.flatMap((r) => r.held.map((h) => h.holder.id)))
    const count = enough()
    return {
      type, count, parts,
      now: [...holders].reduce((sum, id) => sum + enough(id), 0),
      shortest: needs.find((n) => Math.floor(has(n.category_key) / n.quantity) === count)!.category_key,
    }
  })
}

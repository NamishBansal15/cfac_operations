/** Theme value for ordinary flowers and buds, which have no theme. */
export const REGULAR = 'regular'

export type Filterable = {
  category_key: string
  type_key: string | null
  theme: string
  color: string
  low: boolean
  held: { holder: { id: string; name: string } }[]
  words: string
}

/** Every filter that's set must match. Things that aren't a clicker or spinner part have no theme. */
export function matches(item: Filterable, filters: URLSearchParams): boolean {
  const is = (name: string, test: (value: string) => boolean) => {
    const value = filters.get(name)
    return !value || test(value)
  }
  return is('category', (v) => item.category_key === v)
    // Switches only go in clickers, so "Clicker only" includes them.
    && is('type', (v) => item.type_key === v || (v === 'clicker' && item.category_key === 'switches'))
    && is('theme', (v) => (v === REGULAR ? !!item.type_key && !item.theme : item.theme === v))
    && is('color', (v) => item.color === v)
    && is('who', (v) => item.held.some((h) => h.holder.id === v))
    && is('low', () => item.low)
    && is('q', (v) => v.toLowerCase().split(/\s+/).every((word) => item.words.toLowerCase().includes(word)))
}

/** Midnight at the start of a day typed as 2026-12-27, in this device's time zone, plus some days. */
export function startOfDay(day: string, plus = 0): string | null {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y!, m! - 1, d! + plus)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

import { useCallback, useEffect, useState } from 'react'
import { readAll, supabase, type Category, type Color, type Filament, type Holder, type Holding, type Item, type ProductType } from './supabase.ts'
import type { PartSize, RecipePart } from './make.ts'
import { counted } from './text.ts'

export type Held = { holder: Holder; quantity: number }
export type Row = Item & { category: Category; held: Held[]; total: number; low: boolean; about: string; words: string }
export type Data = { categories: Category[]; types: ProductType[]; holders: Holder[]; rows: Row[]; colors: Color[]; filaments: Filament[]; recipe: RecipePart[]; sizes: PartSize[] }

export const readSizes = () => readAll<PartSize>('part_sizes', '*', ['type_key', 'category_key'])
// Removed ones come too, so adding one back can bring back the old row.
export const readColors = () => readAll<Color>('colors', '*', ['name', 'id'])
export const readFilaments = () => readAll<Filament>('filaments', '*', ['brand', 'material', 'color', 'id'])

async function readInventory(): Promise<Data> {
  const [categories, types, items, holders, holdings, colors, filaments, recipe, sizes] = await Promise.all([
    readAll<Category>('categories', 'key, name, unit, low_at, printed', ['sort', 'name']),
    readAll<ProductType>('product_types', 'key, name', ['name']),
    supabase.from('items').select('*').eq('active', true).order('theme').order('type_key').order('name').order('id').returns<Item[]>(),
    readAll<Holder>('holder_list', '*', ['name', 'id']),
    readAll<Holding>('holdings', '*', ['item_id', 'holder_id']),
    readColors(),
    readFilaments(),
    readAll<RecipePart>('recipe_parts', '*', ['type_key', 'category_key']),
    readSizes(),
  ])
  if (items.error) throw items.error
  const rows = items.data.map((item) => {
    const held = holdings
      .filter((h) => h.item_id === item.id)
      .map((h) => ({ holder: holders.find((x) => x.id === h.holder_id)!, quantity: h.quantity }))
      .filter((h) => h.holder)
      .sort((a, b) => b.quantity - a.quantity)
    const total = held.reduce((sum, h) => sum + h.quantity, 0)
    const about = [
      item.theme,
      types.find((t) => t.key === item.type_key)?.name,
      item.bud_color && `${item.bud_color.toLowerCase()} bud`,
      item.switch_color && `${item.switch_color.toLowerCase()} switch`,
    ].filter(Boolean).join(' · ')
    const category = categories.find((c) => c.key === item.category_key)!
    return {
      ...item, held, total, about, category,
      words: [item.name, about, category.name, item.color, item.brand, item.material, ...held.map((h) => h.holder.name)].join(' '),
      low: item.low_at !== null && total <= item.low_at,
    }
  }).sort((a, b) => categories.indexOf(a.category) - categories.indexOf(b.category))
  return { categories, types, holders, rows, colors, filaments, recipe, sizes }
}

export const fullName = (r: Row) => [r.theme, r.name, r.type_key, r.category_key === 'filament' ? '' : r.category.name.toLowerCase()].filter(Boolean).join(' ')

export function useInventory() {
  const [data, setData] = useState<Data>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    try {
      setData(await readInventory())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    void load()
    // Someone else may have changed things while this was in a pocket or another tab.
    const back = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [load])
  return { data, failed, load }
}

/** What one holder has, with their own amounts in place of the team's totals. */
export const heldBy = (rows: Row[], holderId: string): Row[] =>
  rows.flatMap((r) => {
    const mine = r.held.find((h) => h.holder.id === holderId)
    return mine ? [{ ...r, held: [mine], total: mine.quantity, low: false }] : []
  })

/** "85 flowers, 40 buds, 2 spools" */
export function summary(rows: Row[], categories: Category[]): string {
  return categories.flatMap((c) => {
    const list = rows.filter((r) => r.category_key === c.key)
    const n = c.unit === 'grams' ? list.length : list.reduce((sum, r) => sum + r.total, 0)
    return n ? [counted(n, c.unit === 'grams' ? 'spools' : c.name.toLowerCase())] : []
  }).join(', ')
}

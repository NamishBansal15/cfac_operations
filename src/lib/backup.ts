import { readAll, type Category, type Holder, type Item } from './supabase.ts'
import { toCsv } from './text.ts'

function download(text: string, type: string, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = `clicks-${name.replace('.', `-${new Date().toLocaleDateString('en-CA')}.`)}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

type Row = Item & { category: Category; about: string; held: { holder: Holder; quantity: number }[] }

/** One line for each item and person, ready for Excel or Google Sheets. */
export function downloadCounts(rows: Row[]) {
  const lines = rows.flatMap((r) =>
    (r.held.length ? r.held : [{ holder: { name: '' }, quantity: 0 }]).map((h) =>
      [r.category.name, r.name, r.about, h.holder.name, h.quantity, r.category.unit]))
  download(toCsv([['Category', 'Item', 'Details', 'Who has it', 'Count', 'Unit'], ...lines]), 'text/csv', 'counts.csv')
}

/** Every table the app uses. Emails and passwords stay in Supabase and are never included. */
export async function downloadEverything() {
  // The log comes first. Anything it mentions already exists by the time the other tables are read.
  const movements = await readAll('movements', '*', ['id'])
  const [people, roles, role_permissions, categories, product_types, items, holders, colors, filaments, recipe_parts, part_sizes, batches, weighings, settings, printers, person_printers, assignments, tasks, task_work, deliveries, course_steps, quiz_questions, course_progress, print_files, hours, sales] = await Promise.all([
    readAll('people', 'id, name, role_key, skills, equipment, active, print_hours, created_at', ['id']),
    readAll('roles', '*', ['key']),
    readAll('role_permissions', '*', ['role_key', 'permission']),
    readAll('categories', '*', ['key']),
    readAll('product_types', '*', ['key']),
    readAll('items', '*', ['id']),
    readAll('holders', '*', ['id']),
    readAll('colors', '*', ['id']),
    readAll('filaments', '*', ['id']),
    readAll('recipe_parts', '*', ['type_key', 'category_key']),
    readAll('part_sizes', '*', ['type_key', 'category_key']),
    readAll('batches', '*', ['id']),
    readAll('weighings', '*', ['id']),
    readAll('settings', '*', ['key']),
    readAll('printers', '*', ['id']),
    readAll('person_printers', '*', ['person_id', 'printer_id']),
    readAll('assignments', '*', ['id']),
    readAll('tasks', '*', ['id']),
    readAll('task_work', '*', ['id']),
    readAll('deliveries', '*', ['id']),
    readAll('course_steps', '*', ['id']),
    readAll('quiz_questions', 'id, sort, question, choices, active', ['id']),
    readAll('course_progress', '*', ['person_id']),
    readAll('print_files', '*', ['id']),
    readAll('hours', '*', ['id']),
    readAll('sales', '*', ['id']),
  ])
  const tables = { roles, role_permissions, people, categories, product_types, items, holders, movements, colors, filaments, recipe_parts, part_sizes, batches, weighings, settings, printers, person_printers, assignments, tasks, task_work, deliveries, course_steps, quiz_questions, course_progress, print_files, hours, sales }
  download(JSON.stringify({ made_at: new Date().toISOString(), tables }, null, 1), 'application/json', 'backup.json')
}

// Kept free of Deno and npm imports so the ordinary unit tests can run it.

export type NewPerson = {
  name: string
  email: string
  role_key: string
  skills: string[]
  equipment: string[]
}

export type AddRequest =
  | { kind: 'new'; person: NewPerson }
  | { kind: 'change-email'; personId: string; email: string }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function textList(value: unknown, label: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 20 || value.some((v) => typeof v !== 'string' || v.length > 60)) {
    throw new Error(`Check the ${label}.`)
  }
  return [...new Set(value.map((v: string) => v.trim()).filter(Boolean))]
}

/** Checks what the browser sent. Throws an Error with a message that is safe to show. */
export function parseRequest(body: unknown): AddRequest {
  if (typeof body !== 'object' || body === null) throw new Error('Nothing to send.')
  const b = body as Record<string, unknown>

  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : ''
  if (!EMAIL.test(email) || email.length > 254) throw new Error('Enter a valid email address.')

  if (b.change_email_of !== undefined) {
    if (typeof b.change_email_of !== 'string' || !UUID.test(b.change_email_of)) throw new Error('That person was not found.')
    return { kind: 'change-email', personId: b.change_email_of, email }
  }

  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!name || name.length > 80) throw new Error('Enter a name of up to 80 characters.')
  if (typeof b.role_key !== 'string' || !b.role_key) throw new Error('Choose a role.')

  return {
    kind: 'new',
    person: {
      name,
      email,
      role_key: b.role_key,
      skills: textList(b.skills, 'skills'),
      equipment: textList(b.equipment, 'equipment'),
    },
  }
}

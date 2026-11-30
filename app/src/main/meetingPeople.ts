import type { DatabaseSync } from 'node:sqlite'
import { emailName } from '../shared/people'
import type { Person } from '../shared/types'

export const normalizedTitle = (s: string) => (s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')
export const displayName = (p: Person) => p.name && !p.name.includes('@') ? p.name : emailName(p.email || p.name)

export function nameOwners(db: DatabaseSync, extra: Person[] = []) {
  const owners = new Map<string, Set<string>>()
  function remember(email: string, name: string) {
    if (!name || name.includes('@')) return
    const full = normalizedTitle(name)
    for (const key of [full, full.split(' ')[0]]) {
      const ids = owners.get(key) ?? new Set<string>()
      ids.add(email.trim().toLowerCase())
      owners.set(key, ids)
    }
  }
  for (const row of db.prepare('SELECT email, display_name, seen_names FROM people').all()) {
    const email = String(row.email)
    for (const name of [emailName(email), ...JSON.parse(String(row.seen_names)), String(row.display_name ?? '')]) remember(email, name)
  }
  for (const guest of extra) if (guest.email) remember(guest.email, displayName(guest))
  return owners
}

/** Exact terms in a distinctive recurring title. A shared first name cannot identify a guest. */
export function namedInTitle(p: Person, title: string, owners: Map<string, Set<string>>) {
  if (!title.includes(' ')) return false
  const name = normalizedTitle(displayName(p))
  return [name, name.split(' ')[0]].some(key => key.length >= 3 && (owners.get(key)?.size ?? 0) <= 1 && ` ${title} `.includes(` ${key} `))
}

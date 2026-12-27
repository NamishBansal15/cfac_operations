import { useSyncExternalStore } from 'react'

// Pages are addressed after a "#", such as /cfac_operations/#/people. GitHub Pages never sees that
// part, so refreshing or sharing a link to an inner page can't cause a 404.

export type Route = { path: string; params: URLSearchParams }

export function parseHash(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?')
  return { path: '/' + path.replace(/^\/+|\/+$/g, ''), params: new URLSearchParams(query) }
}

const subscribe = (changed: () => void) => {
  window.addEventListener('hashchange', changed)
  return () => window.removeEventListener('hashchange', changed)
}

export const useRoute = () => parseHash(useSyncExternalStore(subscribe, () => window.location.hash))

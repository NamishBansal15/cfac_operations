import { Daisy } from './Flower.tsx'
import { MeContext, useLogin, type Me } from './lib/me.ts'
import { useRoute } from './lib/route.ts'
import { supabase } from './lib/supabase.ts'
import { Account } from './pages/Account.tsx'
import { Assignments } from './pages/Assignments.tsx'
import { Checks } from './pages/Checks.tsx'
import { Guides } from './pages/Guides.tsx'
import { History } from './pages/History.tsx'
import { Home } from './pages/Home.tsx'
import { Impact } from './pages/Impact.tsx'
import { Inventory } from './pages/Inventory.tsx'
import { People } from './pages/People.tsx'
import { Options } from './pages/Options.tsx'
import { PersonPage } from './pages/Person.tsx'
import { Sales } from './pages/Sales.tsx'
import { Cover, SignIn, SignUp } from './pages/SignedOut.tsx'

// Later stages add their page here. People who manage stock start on Inventory, and everyone else on Home.
const pagesFor = (me: Me) => me.can('stock.manage')
  ? [
      { path: '/inventory', name: 'Inventory', Page: Inventory },
      { path: '/mine', name: 'My stuff', Page: Home },
      { path: '/assignments', name: 'Assignments', Page: Assignments },
      { path: '/guides', name: 'Guides', Page: Guides },
      { path: '/impact', name: 'Impact', Page: Impact },
      { path: '/people', name: 'People', Page: People },
    ]
  : [
      { path: '/mine', name: 'Home', Page: Home },
      { path: '/guides', name: 'Guides', Page: Guides },
      { path: '/impact', name: 'Impact', Page: Impact },
      { path: '/people', name: 'People', Page: People },
    ]

export function App() {
  const route = useRoute()
  const login = useLogin()

  if (login.status === 'loading') return <p className="wait" role="status">Loading…</p>
  if (login.status === 'signed-out') return route.path === '/join' ? <SignUp /> : <SignIn />
  if (login.status === 'error') {
    return (
      <Cover title="Can’t connect">
        <p>Check your connection and try again.</p>
        <button className="btn" onClick={login.retry}>Try again</button>
      </Cover>
    )
  }
  if (login.status === 'waiting') {
    return (
      <Cover title="Almost there">
        <p>Your account is made. Ask an admin to approve it, then check again.</p>
        <button className="btn" onClick={login.retry}>Check again</button>
        <button className="link" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button>
      </Cover>
    )
  }
  if (login.status === 'no-access') {
    return (
      <Cover title="No access">
        <p>Your account isn’t active. Ask an admin for help.</p>
        <button className="btn" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button>
      </Cover>
    )
  }

  const onAccount = route.path === '/account'
  const personId = route.path.match(/^\/people\/([^/]+)$/)?.[1]
  const pages = pagesFor(login.me)
  // Opened from another page, so these have no tab of their own.
  const extra = {
    '/options': { Page: Options, needs: 'stock.manage', tab: '/inventory' },
    '/checks': { Page: Checks, needs: 'stock.manage', tab: '/inventory' },
    '/history': { Page: History, needs: 'stock.manage', tab: '/inventory' },
    '/sales': { Page: Sales, needs: 'sales.manage', tab: '/impact' },
  }[route.path]
  const Extra = extra && login.me.can(extra.needs) ? extra : undefined
  const page = pages.find((p) => p.path === (personId ? '/people' : Extra?.tab ?? route.path)) ?? pages[0]!
  return (
    <MeContext value={login.me}>
      <header>
        <div className="wrap">
          <Daisy />
          <strong>Clicks for a Cause</strong>
          <a className="me" href="#/account" aria-label="Your account" aria-current={onAccount ? 'page' : undefined}>
            {[...login.me.person.name][0]?.toUpperCase()}
          </a>
        </div>
      </header>
      <nav aria-label="Sections">
        <div className="wrap">
          {pages.map((p) => (
            <a key={p.path} href={'#' + p.path} aria-current={!onAccount && p === page ? 'page' : undefined}>{p.name}</a>
          ))}
        </div>
      </nav>
      <main className="wrap">{onAccount ? <Account /> : personId ? <PersonPage key={personId} id={personId} /> : Extra ? <Extra.Page /> : <page.Page />}</main>
    </MeContext>
  )
}

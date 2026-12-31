import { Daisy } from './Flower.tsx'
import { MeContext, useLogin, type Me } from './lib/me.ts'
import { useRoute } from './lib/route.ts'
import { supabase } from './lib/supabase.ts'
import { Account } from './pages/Account.tsx'
import { Checks } from './pages/Checks.tsx'
import { History } from './pages/History.tsx'
import { Home } from './pages/Home.tsx'
import { Inventory } from './pages/Inventory.tsx'
import { People } from './pages/People.tsx'
import { Options } from './pages/Options.tsx'
import { PersonPage } from './pages/Person.tsx'
import { Cover, SignIn, SignUp } from './pages/SignedOut.tsx'

// Later stages add their page here. People who manage stock start on Inventory, and everyone else on Home.
const pagesFor = (me: Me) => me.can('stock.manage')
  ? [
      { path: '/inventory', name: 'Inventory', Page: Inventory },
      { path: '/mine', name: 'My stuff', Page: Home },
      { path: '/people', name: 'People', Page: People },
      { path: '/history', name: 'History', Page: History },
    ]
  : [
      { path: '/mine', name: 'Home', Page: Home },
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
  // Opened from Inventory, so these have no tab of their own.
  const Extra = login.me.can('stock.manage') ? { '/options': Options, '/checks': Checks }[route.path] : undefined
  const page = pages.find((p) => p.path === (personId ? '/people' : route.path)) ?? pages[0]!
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
      <main className="wrap">{onAccount ? <Account /> : personId ? <PersonPage key={personId} id={personId} /> : Extra ? <Extra /> : <page.Page />}</main>
    </MeContext>
  )
}

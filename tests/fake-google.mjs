// A stand-in for Google on your own computer. It believes any email you type, so it must never be
// used on the live site. Run it with: node tests/fake-google.mjs
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

export const makeCode = (email, verified = true) => Buffer.from(JSON.stringify({ email, verified })).toString('base64url')

export function startFakeGoogle(port = 54399) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const json = (body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (url.pathname.endsWith('/auth')) {
      const email = url.searchParams.get('email')
      if (email) {
        const back = new URL(url.searchParams.get('redirect_uri'))
        back.search = new URLSearchParams({ code: makeCode(email), state: url.searchParams.get('state') })
        return res.writeHead(302, { location: back.href }).end()
      }
      const keep = ['redirect_uri', 'state'].map((k) => `<input type="hidden" name="${k}" value="${(url.searchParams.get(k) ?? '').replace(/[&"<]/g, (c) => `&#${c.charCodeAt(0)};`)}">`)
      return res.writeHead(200, { 'content-type': 'text/html' })
        .end(`<title>Pretend Google</title><form>${keep.join('')}<label>Email <input name="email" type="email"></label><button>Continue</button></form>`)
    }
    if (url.pathname.endsWith('/token')) {
      let body = ''
      for await (const part of req) body += part
      return json({ access_token: new URLSearchParams(body).get('code'), token_type: 'bearer', expires_in: 3600 })
    }
    if (url.pathname.endsWith('/userinfo')) {
      const { email, verified } = JSON.parse(Buffer.from(req.headers.authorization.split(' ')[1], 'base64url').toString())
      return json({ sub: `fake-${email}`, name: email, email, email_verified: verified })
    }
    res.writeHead(404).end()
  })
  // The database runs in Docker and has to reach this, so it listens beyond this computer's own address.
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '0.0.0.0', () => resolve(server)))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startFakeGoogle()
  console.log('Pretend Google is running. Press Ctrl+C to stop.')
}

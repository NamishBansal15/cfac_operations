# Clicks for a Cause operations app

A private web app for tracking what we have, who has it, and who should do what next.

- **Setting up the live site:** [docs/SETUP.md](docs/SETUP.md)
- **How the database works:** [docs/DATABASE.md](docs/DATABASE.md)
- **Project rules and stages:** [CLAUDE.md](CLAUDE.md)

This repository is public. Never add real names, emails, orders, stock data or secret keys to it.

## Run it on your computer

You need Node 22 and Docker.

```bash
npm install
npx supabase start
cp .env.example .env.local   # then paste in the publishable key it printed
node tests/fake-google.mjs   # in a second terminal: a stand-in for Google sign-in
npm run dev
```

The stand-in is reached at `host.docker.internal`. If your browser can't find that name, add
`127.0.0.1 host.docker.internal` to your computer's hosts file.

## Tests

```bash
npm test          # quick checks
npm run test:db   # security and sign-in tests, needs `npx supabase start`. Clears the local database.
```

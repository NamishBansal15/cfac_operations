import { startFakeGoogle } from '../fake-google.mjs'

export default async function setup() {
  const server = await startFakeGoogle()
  return () => { server.close() }
}

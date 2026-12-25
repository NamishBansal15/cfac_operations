import type { Server } from 'node:http'
export function makeCode(email: string, verified?: boolean): string
export function startFakeGoogle(port?: number): Promise<Server>

import { getRandomPort } from 'get-port-please'
import { ChildProcess, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

export type ServerContext = {
  serverProcess: ChildProcess
  url: (val: string) => string
}

/**
 * Wait until the server answers.
 *
 * It isn't enough that the port is taken. Before Vite listens on the port, it takes the port for a moment to see if it is free.
 */
async function waitForServer(url: string): Promise<void> {
  for (let i = 0; i < 160; i++) {
    const answered = await fetch(url).then(
      () => true,
      () => false
    )
    if (answered) {
      return
    }
    await sleep(100)
  }
  throw new Error(`No answer from ${url}`)
}

export async function startServer(): Promise<ServerContext> {
  const host = '127.0.0.1'
  const port = await getRandomPort(host)

  const serverProcess = spawn('pnpm', ['play:vite', '--port', String(port), '--host', host], {
    stdio: 'inherit',
    env: { ...process.env }
  })

  await waitForServer(`http://${host}:${port}/`)

  return {
    serverProcess,
    url: (val: string) => `http://${host}:${port}${val}`
  }
}

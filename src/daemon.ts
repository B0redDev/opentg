import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { build, HOME, SOCKET } from './paths.ts'
import { up } from './rpc.ts'

type Run = (args: unknown) => Promise<string>

export async function serve(ready: Promise<Record<string, Run>>): Promise<void> {
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  if (await up()) {
    console.error('The opentg daemon is already running.')
    return
  }
  // Bun binds over a socket file left by a dead daemon only once it is gone.
  rmSync(SOCKET, { force: true })

  const started = build()
  const exit = Promise.withResolvers<number>()
  ready.catch(error => {
    console.error(error)
    exit.resolve(1)
  })

  const server = Bun.serve({
    unix: SOCKET,
    async fetch(request, server) {
      // A request waits for Touch ID on the first call, and for uploads after that.
      server.timeout(request, 0)
      try {
        const { tool, args } = (await request.json()) as { tool: string; args: unknown }
        if (tool === 'ping') return Response.json({ ok: started })
        if (tool === 'stop') {
          exit.resolve(0)
          return Response.json({ ok: 'Stopped.' })
        }
        const handlers = await ready
        const run = Object.hasOwn(handlers, tool) ? handlers[tool] : undefined
        if (!run) throw new Error(`Unknown tool ${tool}`)
        return Response.json({ ok: await run(args) })
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  })
  chmodSync(SOCKET, 0o600)

  // Stop listening at once, so no new call lands on a dying daemon, but let the calls in flight finish.
  void exit.promise.then(async code => {
    await server.stop()
    process.exit(code)
  })
}

import { chmodSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { calls } from './approval.ts'
import { build, HOME, makeHome, SOCKET } from './paths.ts'
import { BODY, limitOf, up } from './rpc.ts'

type Run = (args: unknown, via?: 'mcp') => Promise<string>
type Handlers = Record<string, Run>

/** Calls running at once; a ping or a stop does not count. */
export const BUSY = 16
/** How long a client may take to send its request. */
const SENDING = 10_000
/** How long a stopping daemon lets the calls in flight finish. */
const DRAIN = 15_000
const LOCK = join(HOME, 'daemon.lock')
const LOCK_STALE = 30_000
/** Tool calls still running, answered or not. */
const working = new Set<Promise<unknown>>()
const Request = z.object({ tool: z.string(), args: z.unknown(), via: z.literal('mcp').optional() })
const Stop = z.object({ build: z.string().optional() })

/** The work's result, or the signal's reason once it fires; the work itself cannot be cancelled. */
function within<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    work.then(resolve, reject)
  })
}

/** Serves the tools on `socket`; `stamp` is the build it answers a ping with, `stop` ends the daemon. */
export function listen(socket: string, ready: Promise<Handlers>, stamp: string, stop: () => void) {
  let running = 0
  const dispatch = async (tool: string, args: unknown, via?: 'mcp') => {
    const handlers = await ready
    const run = Object.hasOwn(handlers, tool) ? handlers[tool] : undefined
    if (!run) throw new Error(`Unknown tool ${tool}`)
    return run(args, via)
  }
  return Bun.serve({
    unix: socket,
    maxRequestBodySize: BODY,
    async fetch(request, server) {
      // A call waits for Touch ID on the first one, for the user's window, for uploads: what bounds it is below.
      server.timeout(request, 0)
      try {
        const body = await within(request.json(), AbortSignal.timeout(SENDING)).catch(error => {
          throw error instanceof Error && error.name === 'TimeoutError'
            ? new Error('The request took too long to arrive: nothing was done.')
            : error
        })
        const { tool, args, via } = Request.parse(body)
        if (tool === 'ping') return Response.json({ ok: stamp })
        if (tool === 'stop') {
          // A call that found the daemon old stops that one: not the newer one that another call just started.
          const { build } = Stop.parse(args ?? {})
          if (build !== undefined && build !== stamp) return Response.json({ ok: 'Already replaced.' })
          stop()
          return Response.json({ ok: 'Stopped.' })
        }
        if (running >= BUSY) {
          const error = `${BUSY} calls are running already: nothing was done. Try again in a moment, or \`opentg daemon stop\` if they are stuck.`
          return Response.json({ error }, { status: 503 })
        }
        // Counted until the call ends, not until it is given up on: it goes on running.
        const limit = AbortSignal.timeout(limitOf(tool))
        running++
        const work = calls.run(limit, () => dispatch(tool, args, via))
        working.add(work)
        const done = () => {
          running--
          working.delete(work)
        }
        work.then(done, done)
        return Response.json({ ok: await within(work, limit) })
      } catch (error) {
        if (!(error instanceof Error)) return Response.json({ error: String(error) })
        const gaveUp = 'The opentg daemon gave up waiting. If this was a write, look in the chat before trying it again.'
        return Response.json({ error: error.name === 'TimeoutError' ? gaveUp : error.message })
      }
    },
  })
}

/** Runs `work` alone: two starts at once must not both find the socket free, or one removes the other's. */
async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      mkdirSync(LOCK)
      break
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
      // A rename succeeds for one start only: two that both find a lock left by a crash cannot both clear it.
      const taken = statSync(LOCK, { throwIfNoEntry: false })
      if (taken && Date.now() - taken.mtimeMs > LOCK_STALE) {
        const stale = `${LOCK}.${process.pid}.stale`
        try {
          renameSync(LOCK, stale)
          rmSync(stale, { recursive: true, force: true })
        } catch {}
      } else await Bun.sleep(50)
    }
  }
  try {
    return await work()
  } finally {
    rmSync(LOCK, { recursive: true, force: true })
  }
}

/** A thunk is not called when another daemon is already there: it would connect to Telegram for nothing. */
export async function serve(ready: Promise<Handlers> | (() => Promise<Handlers>)): Promise<void> {
  makeHome()
  const exit = Promise.withResolvers<number>()
  const server = await exclusive(async () => {
    if (await up()) return undefined
    // Bun binds over a socket file left by a dead daemon only once it is gone.
    rmSync(SOCKET, { force: true })
    const handlers = typeof ready === 'function' ? ready() : ready
    handlers.catch(error => {
      console.error(error)
      exit.resolve(1)
    })
    const bound = listen(SOCKET, handlers, build(), () => exit.resolve(0))
    chmodSync(SOCKET, 0o600)
    return bound
  })
  if (!server) {
    console.error('The opentg daemon is already running.')
    process.exit(0)
  }

  // Stop listening at once, so no new call lands on a dying daemon, but let the work in flight finish, for a while:
  // a call the daemon already gave up on may still be running.
  void exit.promise.then(async code => {
    await Promise.race([Promise.all([server.stop(), Promise.allSettled(working)]), Bun.sleep(DRAIN)])
    process.exit(code)
  })
}

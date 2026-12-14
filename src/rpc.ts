import { spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { z } from 'zod'
import { build, LOG, makeHome, SELF, SOCKET } from './paths.ts'

/** The most a request may carry, in bytes. */
export const BODY = 1 << 20
/** The longest a call may take: a `wait` of 280 seconds, or a write after the two minutes of its window, queued behind another. */
const CALL_LIMIT = 10 * 60_000
/** Moving a file of up to a gigabyte, over a slow line. */
const TRANSFER_LIMIT = 2 * 60 * 60_000
const TRANSFERS: Record<string, true> = { telegram_download: true, telegram_transcribe: true, telegram_send: true }
export const limitOf = (tool: string) => (Object.hasOwn(TRANSFERS, tool) ? TRANSFER_LIMIT : CALL_LIMIT)
/** What a daemon that is up answers a ping or a stop within. */
const QUICK = 5_000
const START = 30_000

const Reply = z.object({ ok: z.string().optional(), error: z.string().optional() })

async function post(tool: string, args: unknown, via?: 'mcp'): Promise<string> {
  const body = JSON.stringify({ tool, args, via })
  if (Buffer.byteLength(body) > BODY) throw new Error(`Too much to send in one call: the limit is ${BODY} bytes.`)
  const quick = tool === 'ping' || tool === 'stop'
  const response = await fetch('http://tg/', {
    unix: SOCKET,
    method: 'POST',
    body,
    // The daemon gives up on a call by itself; this is for a daemon that does not answer at all.
    signal: AbortSignal.timeout(quick ? QUICK : limitOf(tool) + QUICK),
    timeout: false,
  })
  const reply = Reply.safeParse(await response.json().catch(() => null))
  if (!reply.success) throw new Error(`The opentg daemon answered ${response.status}.`)
  if (reply.data.error !== undefined) throw new Error(reply.data.error)
  return reply.data.ok ?? ''
}

/** The build of the running daemon, or null when none answers. */
function running(): Promise<string | null> {
  return post('ping', {}).then(
    stamp => stamp,
    () => null,
  )
}

export async function up(): Promise<boolean> {
  return (await running()) !== null
}

async function start(): Promise<void> {
  makeHome()
  const log = openSync(LOG, 'a', 0o600)
  const daemon = spawn(SELF[0] ?? process.execPath, [...SELF.slice(1), 'daemon'], {
    detached: true,
    // On Windows a detached process gets a console window of its own.
    windowsHide: true,
    stdio: ['ignore', log, log],
  })
  daemon.unref()
  let exited = false
  daemon.once('exit', () => {
    exited = true
  })
  // Another start may have won: the daemon of this one then ends, and the winner's answers.
  for (const began = Date.now(); ; await Bun.sleep(100)) {
    const gone = exited
    if (await up()) return
    if (gone || Date.now() - began > START) throw new Error(`The opentg daemon did not start, see ${LOG}`)
  }
}

/** Runs a tool in the daemon; the ping keeps a write from ever being sent twice. */
export async function call(tool: string, args: unknown = {}, autostart = true, via?: 'mcp'): Promise<string> {
  const stamp = await running()
  if (stamp === null && !autostart) throw new Error('The opentg daemon is not running.')
  if (autostart && stamp !== build()) {
    // A daemon runs the code it was started from: one older than the code on disk is replaced, unless another call
    // already did, which the daemon sees from the stamp it is told.
    if (stamp !== null) await post('stop', { build: stamp }).catch(() => {})
    await start()
  }
  return post(tool, args, via)
}

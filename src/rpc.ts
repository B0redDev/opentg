import { spawn } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import { build, HOME, LOG, SELF, SOCKET } from './paths.ts'

async function post(tool: string, args: unknown): Promise<string> {
  const response = await fetch('http://tg/', {
    unix: SOCKET,
    method: 'POST',
    body: JSON.stringify({ tool, args }),
    timeout: false,
  })
  const { ok, error } = (await response.json()) as { ok?: string; error?: string }
  if (error !== undefined) throw new Error(error)
  return ok ?? ''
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
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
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
  while (!(await up())) {
    if (exited) throw new Error(`The opentg daemon did not start, see ${LOG}`)
    await Bun.sleep(100)
  }
}

/** Runs a tool in the daemon; the ping keeps a write from ever being sent twice. */
export async function call(tool: string, args: unknown = {}, autostart = true): Promise<string> {
  const stamp = await running()
  if (stamp === null && !autostart) throw new Error('The opentg daemon is not running.')
  if (autostart && stamp !== build()) {
    // A daemon runs the code it was started from: one older than the code on disk is replaced.
    if (stamp !== null) await post('stop', {}).catch(() => {})
    await start()
  }
  return post(tool, args)
}

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'

// Set by the release build; a checkout has none.
declare const OPENTG_BUILD: string | undefined

export const WINDOWS = process.platform === 'win32'

function home(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library/Application Support/opentg')
  if (WINDOWS) return join(process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'), 'opentg')
  return join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local/state'), 'opentg')
}

/** Everything opentg keeps: its config, the daemon's socket and logs, and the secrets when they live in a file. */
export const HOME = process.env.OPENTG_HOME ?? home()
export const CONFIG = join(HOME, 'config.json')
export const SOCKET = join(HOME, 'daemon.sock')
export const LOG = join(HOME, 'daemon.log')
export const WRITES = join(HOME, 'writes.log')
export const DOWNLOADS = join(homedir(), 'Downloads/opentg')

// Replaces the folder's whole access list with one entry, the user's, which the files in it inherit (the socket,
// secrets.json): nothing inherited from above, nothing left of a list it was made with.
const OWNER_ONLY = `
$ErrorActionPreference = 'Stop'
$list = New-Object System.Security.AccessControl.DirectorySecurity
$list.SetAccessRuleProtection($true, $false)
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$list.AddAccessRule($rule)
(Get-Item -LiteralPath $env:OPENTG_KEEP -Force).SetAccessControl($list)`

// By absolute path: whatever PATH holds is not what decides who may read the folder.
const SYSTEM = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const OWNER = ':(OI)(CI)(F)'

/** Whether the folder's access list is one entry, full control of the user running this, inherited by what is in it. */
function ownerOnly(): boolean {
  const done = Bun.spawnSync([join(SYSTEM, 'icacls.exe'), HOME], { windowsHide: true, timeout: 10_000 })
  if (done.exitCode !== 0) return false
  const entries = done.stdout.toString().replace(HOME, '').split('\n').filter(line => line.includes(':('))
  const entry = entries[0]?.trim() ?? ''
  // The name only: the domain in front of it is the machine's or the network's, and icacls does not print the SID.
  const account = entry.slice(0, -OWNER.length).split('\\').pop()?.toLowerCase()
  return entries.length === 1 && entry.endsWith(OWNER) && account === userInfo().username.toLowerCase()
}

let kept = false

/** Makes HOME, for this user alone: mode 700, and on Windows, which has no modes, an access list of that one user. */
export function makeHome(): void {
  // A folder made anew (after a reset) inherits its parent's list: the earlier check was for another folder.
  if (!existsSync(HOME)) kept = false
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  if (!WINDOWS) {
    // The mode above is for a folder it makes: one that was there before keeps the one it had.
    if ((statSync(HOME).mode & 0o777) !== 0o700) chmodSync(HOME, 0o700)
    return
  }
  // PowerShell takes a second: once the list is right, this run need not look again.
  if (kept) return
  if (!ownerOnly()) {
    // The path goes by the environment, not in the script.
    const done = Bun.spawnSync(
      [join(SYSTEM, 'WindowsPowerShell/v1.0/powershell.exe'), '-NoProfile', '-NonInteractive', '-Command', OWNER_ONLY],
      { env: { ...process.env, OPENTG_KEEP: HOME }, windowsHide: true, timeout: 30_000 },
    )
    if (done.exitCode !== 0) {
      const why = (done.stdout.toString() + done.stderr.toString()).trim() || 'it took too long'
      throw new Error(`Could not keep ${HOME} to you alone, so nothing is stored there: ${why}`)
    }
  }
  kept = true
}

/** Writes a file only the user can read, all of it or none: a reader never finds half of it. */
export function writePrivate(path: string, data: string): void {
  makeHome()
  const temp = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

/**
 * Opens an address in the user's browser; false when nothing here can. Linux tries xdg-open, then the ways WSL
 * reaches the Windows browser: wslview, and explorer.exe, which WSL puts on PATH.
 */
export function openUrl(url: string): boolean {
  const opener = (process.platform === 'darwin' ? ['open'] : WINDOWS ? ['explorer'] : ['xdg-open', 'wslview', 'explorer.exe'])
    .map(name => Bun.which(name, { PATH: process.env.PATH }))
    .find(path => path !== null)
  if (opener) Bun.spawn([opener, url], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
  return opener !== undefined
}

/** How to start this same program again: a release is one binary, a checkout is bun plus the entry file. */
export const SELF = /^(\/\$bunfs\/|B:[\\/]~BUN[\\/])/.test(Bun.main) ? [process.execPath] : [process.execPath, Bun.main]

/** How an MCP client starts this program: absolute, through the link on PATH when it is this same binary. */
export function launcher(): string[] {
  if (SELF.length > 1) return SELF
  const linked = Bun.which('opentg')
  return linked && realpathSync(linked) === realpathSync(process.execPath) ? [linked] : SELF
}

/** Changes whenever the code or the config does: a daemon started before the change runs a stale one. */
export function build(): string {
  const hash = new Bun.CryptoHasher('sha1')
  const add = (file: string) => {
    if (existsSync(file)) hash.update(readFileSync(file))
  }
  add(CONFIG)
  if (typeof OPENTG_BUILD === 'string') return `${OPENTG_BUILD}:${hash.digest('hex')}`
  // The content, not the modification time: a file put back as it was, or copied with its date, still changed.
  const files = readdirSync(import.meta.dir, { withFileTypes: true }).filter(entry => entry.isFile())
  for (const file of files.map(entry => entry.name).sort()) add(join(import.meta.dir, file))
  add(join(import.meta.dir, '../bun.lock'))
  return hash.digest('hex')
}
